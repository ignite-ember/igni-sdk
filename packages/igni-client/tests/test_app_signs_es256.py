"""An app with an EC P-256 key signs in with ES256, as igni server's portal and token endpoint take it."""

from __future__ import annotations

import base64
import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519, rsa
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature

from igni_client import App
from igni_client.auth.keys import AppKey, ClientAssertion, EcJwk, Jwk
from tests.igni_server_verifier import IgniServerCode, Refused, Registered

ISSUER = "https://igni.example.test"


def _codes() -> Iterator[IgniServerCode]:
    yield IgniServerCode.replica()
    found = IgniServerCode.find()
    if found is not None:
        yield found


@pytest.fixture(params=list(_codes()), ids=lambda code: code.name)
def server(request: pytest.FixtureRequest) -> IgniServerCode:
    code: IgniServerCode = request.param
    return code


def _pem(key: Any) -> str:
    pem: bytes = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    return pem.decode()


def _private_jwk(key: ec.EllipticCurvePrivateKey, **extra: str) -> dict[str, str]:
    jwk: dict[str, str] = json.loads(jwt.algorithms.ECAlgorithm.to_jwk(key))
    return {**jwk, **extra}


async def _signed_in(server: IgniServerCode, **key: Any) -> tuple[App, str, dict[str, Any]]:
    """An app with `key`, registered on igni server; its assertion and the claims igni read."""
    registered: list[Registered] = []
    sent: list[str] = []

    def route(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/.well-known/openid-configuration":
            return httpx.Response(200, json={"issuer": ISSUER})
        assertion = parse_qs(request.content.decode())["client_assertion"][0]
        sent.append(assertion)
        try:
            server.verify(assertion, registered[0], client_id="app-bot", audiences={ISSUER})
        except Refused as exc:
            return httpx.Response(
                401, json={"error": "invalid_client", "error_description": str(exc)}
            )
        return httpx.Response(200, json={"access_token": "t", "expires_in": 600})

    http = httpx.AsyncClient(transport=httpx.MockTransport(route))
    app = App("app-bot", server="http://igni.test", http=http, **key)
    registered.append(server.register(json.loads(app.public_jwks().model_dump_json())))
    assert registered[0].thumbprint == app.thumbprint()
    async with app:
        assert await app.token() == "t"
    claims = server.verify(sent[0], registered[0], client_id="app-bot", audiences={ISSUER})
    return app, sent[0], claims


def _app(**key: Any) -> App:
    return App("app-bot", server="http://igni.test", **key)


async def test_an_app_with_an_ec_p256_pem_signs_in_with_es256(server: IgniServerCode) -> None:
    app, assertion, claims = await _signed_in(
        server, key_pem=_pem(ec.generate_private_key(ec.SECP256R1()))
    )

    assert app.algorithm == "ES256"
    header = jwt.get_unverified_header(assertion)
    assert (header["alg"], header["kid"]) == ("ES256", app.thumbprint())
    assert (claims["iss"], claims["sub"], claims["aud"]) == ("app-bot", "app-bot", ISSUER)


async def test_an_app_with_an_ec_p256_private_jwk_signs_in_with_es256(
    server: IgniServerCode,
) -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    app, assertion, _ = await _signed_in(server, key_jwk=_private_jwk(key))

    assert jwt.get_unverified_header(assertion)["alg"] == "ES256"
    assert app.thumbprint() == AppKey.from_pem(_pem(key)).thumbprint()


async def test_a_private_jwk_s_own_kid_is_the_one_its_assertions_name(
    server: IgniServerCode,
) -> None:
    jwk = json.dumps(_private_jwk(ec.generate_private_key(ec.SECP256R1()), kid="k1"))

    app, assertion, _ = await _signed_in(server, key_jwk=jwk)

    assert jwt.get_unverified_header(assertion)["kid"] == "k1"
    assert app.public_jwks().keys[0].kid == "k1"


async def test_an_app_reads_an_ec_key_from_a_pem_or_jwk_file(
    server: IgniServerCode, tmp_path: Path
) -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    (tmp_path / "key.pem").write_text(_pem(key))
    (tmp_path / "key.json").write_text(json.dumps(_private_jwk(key)))

    from_jwk, _, _ = await _signed_in(server, key_file=tmp_path / "key.json")

    assert _app(key_file=tmp_path / "key.pem").thumbprint() == from_jwk.thumbprint()


async def test_an_app_with_an_rsa_key_still_signs_in_with_rs256(server: IgniServerCode) -> None:
    app, assertion, _ = await _signed_in(
        server, key_pem=_pem(rsa.generate_private_key(public_exponent=65537, key_size=2048))
    )

    assert app.algorithm == "RS256"
    header = jwt.get_unverified_header(assertion)
    assert (header["alg"], header["kid"]) == ("RS256", app.thumbprint())
    assert isinstance(app.public_jwks().keys[0], Jwk)


def test_an_es256_signature_is_raw_r_and_s_not_der() -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    token = AppKey.from_pem(_pem(key)).sign(
        ClientAssertion(iss="a", sub="a", aud=ISSUER, iat=1, exp=2, jti="j")
    )
    head, payload, signature = token.split(".")
    raw = base64.urlsafe_b64decode(signature + "=" * (-len(signature) % 4))

    assert len(raw) == 64
    r, s = int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big")
    key.public_key().verify(
        encode_dss_signature(r, s),
        f"{head}.{payload}".encode(),
        ec.ECDSA(hashes.SHA256()),
    )


def test_an_ec_app_s_jwk_set_is_the_json_an_admin_pastes() -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    app = _app(key_pem=_pem(key))

    jwk = json.loads(app.public_jwks().model_dump_json())["keys"][0]

    assert list(jwk) == ["kty", "use", "alg", "kid", "crv", "x", "y"]
    assert (jwk["kty"], jwk["use"], jwk["alg"], jwk["crv"]) == ("EC", "sig", "ES256", "P-256")
    assert len(base64.urlsafe_b64decode(jwk["x"] + "=")) == 32
    assert jwt.PyJWK(jwk).key.public_numbers() == key.public_key().public_numbers()
    assert isinstance(app.public_jwks().keys[0], EcJwk)


def test_an_ec_key_on_another_curve_is_refused_by_name() -> None:
    p384 = ec.generate_private_key(ec.SECP384R1())

    with pytest.raises(ValueError, match=r"must be on P-256 \(ES256\); this one is on secp384r1"):
        _app(key_pem=_pem(p384))
    with pytest.raises(ValueError, match=r"must be on P-256 \(ES256\); this one is on P-384"):
        _app(key_jwk=json.loads(jwt.algorithms.ECAlgorithm.to_jwk(p384)))


def test_a_key_of_another_kind_or_a_public_jwk_is_refused_clearly() -> None:
    public = json.loads(
        jwt.algorithms.ECAlgorithm.to_jwk(ec.generate_private_key(ec.SECP256R1()).public_key())
    )

    with pytest.raises(ValueError, match="must be an RSA or EC P-256 private key"):
        _app(key_pem=_pem(ed25519.Ed25519PrivateKey.generate()))
    with pytest.raises(ValueError, match="must be an RSA or EC P-256 private key"):
        _app(key_jwk={"kty": "oct", "k": "c2VjcmV0"})
    with pytest.raises(ValueError, match="must be an RSA or EC P-256 private key"):
        _app(key_jwk="{not json")
    with pytest.raises(ValueError, match="this JWK is a public key"):
        _app(key_jwk=public)


def test_the_server_check_refuses_an_assertion_under_another_key(server: IgniServerCode) -> None:
    signer = AppKey.from_pem(_pem(ec.generate_private_key(ec.SECP256R1())))
    other = AppKey.from_pem(_pem(ec.generate_private_key(ec.SECP256R1())))
    registered = server.register(json.loads(other.jwks().model_dump_json()))
    claims = ClientAssertion(
        iss="app-bot", sub="app-bot", aud=ISSUER, iat=1, exp=4_000_000_000, jti="j"
    )

    with pytest.raises(Refused, match="no registered key has kid"):
        server.verify(signer.sign(claims), registered, client_id="app-bot", audiences={ISSUER})
