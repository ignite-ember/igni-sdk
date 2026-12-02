"""igni server's `private_key_jwt` check of an app, replicated from its code.

Copied from ignite-ember/igni-server (main), each piece from the file named:

* `app/services/identity/jwk.py` — `PublicJwk` (the key types, `crv` only
  `P-256`, the private members refused, the RFC 7638 thumbprint, the
  algorithm chosen by `kty`), `JwkSet.find` and `SubmittedJwks.public_keys`,
  which the portal's app registration (`app/services/portal/apps.py`) reads a
  pasted JWK set with before it stores `keys.model_dump(exclude_none=True)`
  and the first key's thumbprint;
* `app/security/jose.py` — `decode` and `_candidates`;
* `app/services/identity/assertions.py` — `ClientAssertions._key_for` and
  `ClientAssertions._verified`.

`IgniServerCode.find()` loads the real modules instead when an igni-server
checkout is beside this repository (or at `IGNI_SERVER_DIR`), so the copy is
held against the original wherever both are present.
"""

from __future__ import annotations

import base64
import hashlib
import importlib
import json
import os
import sys
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any, Literal, Protocol

import jwt
from jwt import PyJWK
from jwt.exceptions import PyJWKError, PyJWTError
from pydantic import BaseModel, ConfigDict, Field

PRIVATE_MEMBERS = frozenset({"d", "p", "q", "dp", "dq", "qi", "oth", "k"})
Algorithm = Literal["RS256", "ES256"]
_ALGORITHM_FOR: dict[str, Algorithm] = {"RSA": "RS256", "EC": "ES256"}
ASYMMETRIC = frozenset(
    {"RS256", "RS384", "RS512", "ES256", "ES384", "ES512", "PS256", "PS384", "PS512"}
)


class TokenError(ValueError):
    """jose.py's one error."""


class Refused(Exception):
    """`OAuthError.invalid_client`, as assertions.py raises it."""


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


class PublicJwk(BaseModel):
    """jwk.py's `PublicJwk`."""

    model_config = ConfigDict(extra="forbid")

    kty: Literal["RSA", "EC"]
    kid: str = Field(default="", max_length=128)
    use: Literal["sig"] = "sig"
    alg: Algorithm | None = None
    n: str | None = None
    e: str | None = None
    crv: Literal["P-256"] | None = None
    x: str | None = None
    y: str | None = None

    @classmethod
    def from_mapping(cls, raw: dict[str, object]) -> PublicJwk:
        """jwk.py's `PublicJwk.from_mapping`."""
        leaked = sorted(PRIVATE_MEMBERS & set(raw))
        if leaked:
            raise ValueError(f"this is a private key (it has {', '.join(leaked)})")
        key = cls.model_validate(raw)
        if key.kty == "RSA" and not (key.n and key.e):
            raise ValueError("an RSA key needs n and e")
        if key.kty == "EC" and not (key.crv and key.x and key.y):
            raise ValueError("an EC key needs crv, x and y")
        return key

    def thumbprint(self) -> str:
        """jwk.py's `PublicJwk.thumbprint`."""
        if self.kty == "RSA":
            members = {"e": self.e, "kty": "RSA", "n": self.n}
        else:
            members = {"crv": self.crv, "kty": "EC", "x": self.x, "y": self.y}
        canonical = json.dumps(members, separators=(",", ":"), sort_keys=True).encode()
        return _b64url(hashlib.sha256(canonical).digest())

    def as_dict(self) -> dict[str, str]:
        """jwk.py's `PublicJwk.as_dict`."""
        return self.model_dump(exclude_none=True)

    @property
    def algorithm(self) -> Algorithm:
        """jwk.py's `PublicJwk.algorithm`: chosen by the key, never the header."""
        return _ALGORITHM_FOR[self.kty]


class JwkSet(BaseModel):
    """jwk.py's `JwkSet`."""

    keys: list[PublicJwk] = Field(default_factory=list)

    def find(self, kid: str) -> PublicJwk | None:
        """jwk.py's `JwkSet.find`."""
        return next((key for key in self.keys if key.kid == kid), None)


class SubmittedJwks(BaseModel):
    """jwk.py's `SubmittedJwks`."""

    keys: list[dict[str, object]] = Field(default_factory=list)

    def public_keys(self) -> JwkSet:
        """jwk.py's `SubmittedJwks.public_keys`."""
        if not self.keys or len(self.keys) > 3:
            raise ValueError("jwks must hold one to three public keys")
        return JwkSet(keys=[PublicJwk.from_mapping(dict(key)) for key in self.keys])


def _candidates(key: Mapping[str, Any], kid: str | None) -> list[PyJWK]:
    members = key.get("keys")
    jwks = [k for k in members if isinstance(k, Mapping)] if isinstance(members, list) else [key]
    if kid:
        named = [k for k in jwks if k.get("kid") == kid]
        jwks = named or ([] if len(jwks) > 1 else jwks)
    found: list[PyJWK] = []
    for item in jwks:
        try:
            found.append(PyJWK(dict(item)))
        except PyJWKError:
            continue
    return found


def decode(
    token: str,
    key: Mapping[str, Any],
    *,
    algorithms: Iterable[str],
    issuer: str | None = None,
    require: Iterable[str] = (),
    verify_aud: bool = True,
) -> dict[str, Any]:
    """jose.py's `decode`, for the arguments assertions.py passes."""
    allowed = list(algorithms)
    if not allowed or any(a not in ASYMMETRIC for a in allowed):
        raise ValueError("refusing to verify with non-asymmetric algorithms")
    kid = jwt.get_unverified_header(token).get("kid")
    candidates = _candidates(key, kid if isinstance(kid, str) else None)
    if not candidates:
        raise TokenError("no key matches this token")
    last: Exception | None = None
    for candidate in candidates:
        try:
            return dict(
                jwt.decode(
                    token,
                    candidate,
                    algorithms=allowed,
                    issuer=issuer,
                    options={"require": list(require), "verify_aud": verify_aud},
                )
            )
        except jwt.InvalidSignatureError as exc:
            last = exc
        except PyJWTError as exc:
            raise TokenError(str(exc)) from exc
    raise TokenError(str(last) if last else "signature verification failed")


class _Code(Protocol):
    """What the check needs of igni server: its key models and its `jose.decode`."""

    SubmittedJwks: Any
    JwkSet: Any
    TokenError: Any

    def decode(self, token: str, key: Mapping[str, Any], **kwargs: Any) -> dict[str, Any]: ...


class _Replica:
    """The copy above."""

    SubmittedJwks = SubmittedJwks
    JwkSet = JwkSet
    TokenError = TokenError

    def decode(self, token: str, key: Mapping[str, Any], **kwargs: Any) -> dict[str, Any]:
        return decode(token, key, **kwargs)


class _Original:
    """The real modules of an igni-server checkout."""

    def __init__(self, root: Path) -> None:
        if str(root) not in sys.path:
            sys.path.insert(0, str(root))
        jwk = importlib.import_module("app.services.identity.jwk")
        self._jose = importlib.import_module("app.security.jose")
        self.SubmittedJwks = jwk.SubmittedJwks
        self.JwkSet = jwk.JwkSet
        self.TokenError = self._jose.TokenError

    def decode(self, token: str, key: Mapping[str, Any], **kwargs: Any) -> dict[str, Any]:
        decoded: dict[str, Any] = self._jose.decode(token, key, **kwargs)
        return decoded


class Registered(BaseModel):
    """An app as the portal stores it: its JWK set and the thumbprint it shows."""

    jwks: dict[str, Any]
    thumbprint: str


class IgniServerCode:
    """The portal's registration of an app and the token endpoint's check of its assertion."""

    def __init__(self, code: _Code, name: str) -> None:
        self._code = code
        self.name = name

    @classmethod
    def replica(cls) -> IgniServerCode:
        """The line-for-line copy in this module."""
        return cls(_Replica(), "replica")

    @classmethod
    def find(cls) -> IgniServerCode | None:
        """igni server's own modules, when a checkout of it is here; `None` otherwise."""
        here = Path(__file__).resolve().parents[3]
        for root in (os.environ.get("IGNI_SERVER_DIR"), here.parent / "igni-server"):
            if root and (Path(root) / "app" / "services" / "identity" / "jwk.py").is_file():
                return cls(_Original(Path(root)), "igni-server")
        return None

    def register(self, pasted: Mapping[str, Any]) -> Registered:
        """`app/services/portal/apps.py`: read the pasted set, store it and its thumbprint."""
        keys = self._code.SubmittedJwks.model_validate(dict(pasted)).public_keys()
        return Registered(
            jwks=keys.model_dump(exclude_none=True), thumbprint=keys.keys[0].thumbprint()
        )

    def verify(
        self, assertion: str, registered: Registered, *, client_id: str, audiences: set[str]
    ) -> dict[str, Any]:
        """assertions.py's `_key_for` then `_verified`; raises `Refused` as it refuses."""
        keys = self._code.JwkSet.model_validate(registered.jwks)
        kid = str(jwt.get_unverified_header(assertion).get("kid") or "")
        if kid:
            key = keys.find(kid)
            if key is None:
                raise Refused(f"no registered key has kid {kid!r}")
        elif len(keys.keys) == 1:
            key = keys.keys[0]
        else:
            raise Refused("this client has several keys; name one with kid")
        try:
            claims = self._code.decode(
                assertion,
                key.as_dict(),
                algorithms=[key.algorithm],
                issuer=client_id,
                require=("exp", "jti"),
                verify_aud=False,
            )
        except self._code.TokenError as exc:
            raise Refused(f"the client assertion did not verify: {exc}") from exc
        audience = claims.get("aud")
        named = {audience} if isinstance(audience, str) else set(audience or [])
        if not named & audiences:
            raise Refused("the assertion's aud must be this server's issuer or token endpoint")
        return claims
