"""An app's key, RSA (RS256) or EC P-256 (ES256): loaded, published as a JWK set, signing."""

from __future__ import annotations

import base64
import hashlib
import json
import os
from collections.abc import Mapping
from pathlib import Path
from typing import Annotated, Any, Final, Literal

import jwt
from cryptography.exceptions import UnsupportedAlgorithm
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from jwt.algorithms import ECAlgorithm, RSAAlgorithm
from jwt.exceptions import InvalidKeyError
from pydantic import BaseModel, Field

#: The algorithm an RSA key signs with; 0.1.0's name for the only one.
ALGORITHM: Final = "RS256"
#: The algorithm an EC P-256 key signs with.
EC_ALGORITHM: Final = "ES256"
#: The bytes of one P-256 coordinate, as a JWK writes it (RFC 7518 §6.2.1.2).
_P256_BYTES: Final = 32

_UNSUPPORTED: Final = (
    "an app's key must be an RSA or EC P-256 private key, as an unencrypted PEM or a private JWK"
)


class Jwk(BaseModel):
    """One public RSA signing key, as RFC 7517 writes it."""

    kty: Literal["RSA"] = "RSA"
    use: Literal["sig"] = "sig"
    alg: Literal["RS256"] = ALGORITHM
    kid: str
    n: str
    e: str


class EcJwk(BaseModel):
    """One public EC P-256 signing key, as RFC 7517 writes it."""

    kty: Literal["EC"] = "EC"
    use: Literal["sig"] = "sig"
    alg: Literal["ES256"] = EC_ALGORITHM
    kid: str
    crv: Literal["P-256"] = "P-256"
    x: str
    y: str


class JwkSet(BaseModel):
    """A JWK set: what an org admin registers for an app."""

    keys: list[Annotated[Jwk | EcJwk, Field(discriminator="kty")]]


class ClientAssertion(BaseModel):
    """The claims of a `private_key_jwt` client assertion (RFC 7523)."""

    iss: str
    sub: str
    aud: str
    iat: int
    exp: int
    jti: str


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _b64url_uint(value: int, length: int | None = None) -> str:
    return _b64url(value.to_bytes(length or (value.bit_length() + 7) // 8 or 1, "big"))


def _off_curve(curve: object) -> ValueError:
    return ValueError(f"an app's EC key must be on P-256 (ES256); this one is on {curve}")


class AppKey:
    """An app's private key: RSA (RS256) or EC P-256 (ES256)."""

    def __init__(
        self, key: rsa.RSAPrivateKey | ec.EllipticCurvePrivateKey, *, kid: str | None = None
    ) -> None:
        if isinstance(key, ec.EllipticCurvePrivateKey) and not isinstance(key.curve, ec.SECP256R1):
            raise _off_curve(key.curve.name)
        self._key = key
        self._kid = kid or None

    @classmethod
    def load(cls, text: str) -> AppKey:
        """The key in `text`: a private JWK when it is JSON, a PEM otherwise."""
        if text.lstrip().startswith("{"):
            return cls.from_jwk(text)
        return cls.from_pem(text)

    @classmethod
    def from_pem(cls, pem: str) -> AppKey:
        """The key in an unencrypted PEM: RSA, or EC on P-256."""
        try:
            loaded = serialization.load_pem_private_key(pem.encode(), password=None)
        except (ValueError, TypeError, UnsupportedAlgorithm) as exc:
            # Garbage, a key with a password (a TypeError) and a curve this build lacks alike.
            raise ValueError(_UNSUPPORTED) from exc
        if not isinstance(loaded, rsa.RSAPrivateKey | ec.EllipticCurvePrivateKey):
            raise ValueError(_UNSUPPORTED)
        return cls(loaded)

    @classmethod
    def from_jwk(cls, jwk: Mapping[str, Any] | str) -> AppKey:
        """The key in a private JWK: RSA, or EC on P-256; its own `kid` is kept."""
        try:
            members = dict(json.loads(jwk) if isinstance(jwk, str) else jwk)
        except (ValueError, TypeError) as exc:
            raise ValueError(_UNSUPPORTED) from exc
        kty = members.get("kty")
        if kty == "EC" and members.get("crv") != "P-256":
            raise _off_curve(members.get("crv"))
        if kty not in ("RSA", "EC"):
            raise ValueError(_UNSUPPORTED)
        if "d" not in members:
            raise ValueError("this JWK is a public key; an app signs with its private key (d)")
        try:
            loaded = (ECAlgorithm if kty == "EC" else RSAAlgorithm).from_jwk(members)
        except (InvalidKeyError, ValueError, TypeError) as exc:
            raise ValueError(_UNSUPPORTED) from exc
        if not isinstance(loaded, rsa.RSAPrivateKey | ec.EllipticCurvePrivateKey):
            raise ValueError(_UNSUPPORTED)
        kid = members.get("kid")
        return cls(loaded, kid=kid if isinstance(kid, str) else None)

    @staticmethod
    def generate(path: str | Path) -> Path:
        """Make a new RSA key and write it to `path`, readable by its owner only."""
        target = Path(path).expanduser()
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        pem = key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "wb") as handle:
            # `os.open`'s mode applies only to a file it creates; one that was already here keeps its own.
            os.fchmod(handle.fileno(), 0o600)
            handle.write(pem)
        return target

    @property
    def algorithm(self) -> Literal["RS256", "ES256"]:
        """What the key signs with: `RS256` for RSA, `ES256` for EC P-256."""
        return EC_ALGORITHM if isinstance(self._key, ec.EllipticCurvePrivateKey) else ALGORITHM

    @property
    def kid(self) -> str:
        """The `kid` an assertion names: the JWK's own when it had one, else the thumbprint."""
        return self._kid or self.thumbprint()

    def _public(self) -> Jwk | EcJwk:
        if isinstance(self._key, ec.EllipticCurvePrivateKey):
            point = self._key.public_key().public_numbers()
            return EcJwk(
                kid="",
                x=_b64url_uint(point.x, _P256_BYTES),
                y=_b64url_uint(point.y, _P256_BYTES),
            )
        numbers = self._key.public_key().public_numbers()
        return Jwk(kid="", n=_b64url_uint(numbers.n), e=_b64url_uint(numbers.e))

    def thumbprint(self) -> str:
        """The key's RFC 7638 thumbprint: what an admin compares, and the default `kid`."""
        members = self._public().model_dump(include={"crv", "e", "kty", "n", "x", "y"})
        canonical = json.dumps(members, separators=(",", ":"), sort_keys=True).encode()
        return _b64url(hashlib.sha256(canonical).digest())

    def jwks(self) -> JwkSet:
        """The public half, as a JWK set."""
        return JwkSet(keys=[self._public().model_copy(update={"kid": self.kid})])

    def sign(self, assertion: ClientAssertion) -> str:
        """The assertion as a compact JWT, signed with the key's own algorithm."""
        return jwt.encode(
            assertion.model_dump(),
            self._key,
            algorithm=self.algorithm,
            headers={"kid": self.kid},
        )
