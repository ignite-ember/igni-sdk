"""An app of an organisation, signing in as itself."""

from __future__ import annotations

import time
import uuid
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

import httpx
from pydantic import BaseModel

from igni_client.auth.approvals import ApprovalPolicies
from igni_client.auth.grants import ClientCredentialsGrant, ServiceTokenExchangeGrant, SpaceExchangeGrant
from igni_client.auth.keys import AppKey, ClientAssertion, JwkSet
from igni_client.auth.server import IgniServer
from igni_client.auth.spaces import Spaces
from igni_client.auth.tokens import IssuedToken, TokenCache


class App:
    """An app of an organisation, signing in as itself.

    `server` is igni server's address (not the gateway's). The key is the
    app's private key — RSA (signs RS256) or EC P-256 (signs ES256) — as an
    unencrypted PEM or a private JWK, given as exactly one of `key_file=`,
    `key_pem=` or `key_jwk=`. Its public half — `public_jwks()` — is what an
    org admin registers for the app on igni server. Until they have, a
    token request is refused with `AuthError`.
    """

    #: Renew a token this many seconds before it runs out.
    RENEW_BEFORE = 60
    #: How long a client assertion lives; one is made per token request.
    ASSERTION_LIFETIME = 60

    def __init__(
        self,
        app_id: str,
        *,
        server: str,
        key_file: str | Path | None = None,
        key_pem: str | None = None,
        key_jwk: Mapping[str, Any] | str | None = None,
        http: httpx.AsyncClient | None = None,
        clock: Callable[[], float] = time.time,
    ) -> None:
        if not app_id:
            raise ValueError("an app needs its app id")
        given = [source is not None for source in (key_file, key_pem, key_jwk)]
        if given.count(True) != 1:
            raise ValueError("give the app's key as exactly one of key_file=, key_pem= or key_jwk=")
        self.app_id = app_id
        self.clock = clock
        if key_jwk is not None:
            self._key = AppKey.from_jwk(key_jwk)
        elif key_pem is not None:
            self._key = AppKey.load(key_pem)
        elif key_file is not None:
            self._key = AppKey.load(Path(key_file).expanduser().read_text())
        self._server = IgniServer(server, http=http)
        # The clock and the margin are read at each renewal, so either set later is honoured.
        self._tokens = TokenCache(lambda: self.clock(), renew_before=lambda: self.RENEW_BEFORE)
        self._service_tokens: dict[str, TokenCache] = {}

    @staticmethod
    def generate_key(path: str | Path) -> Path:
        """Make a new RSA key for an app and write it to `path`, readable by its owner only."""
        return AppKey.generate(path)

    @property
    def server(self) -> str:
        """igni server's address; assignable, as it was a plain attribute in 0.1.0."""
        return self._server.url

    @server.setter
    def server(self, url: str) -> None:
        self._server.url = url

    @property
    def algorithm(self) -> str:
        """What the app's assertions are signed with: `RS256` or `ES256`, as its key is."""
        return self._key.algorithm

    def thumbprint(self) -> str:
        """The key's RFC 7638 thumbprint: what an admin compares, and the default `kid`."""
        return self._key.thumbprint()

    def public_jwks(self) -> JwkSet:
        """The public key as a JWK set: what an org admin registers for this app."""
        return self._key.jwks()

    async def token(self) -> str:
        """The app's own token (`token_use=app`), renewed shortly before it runs out."""
        return await self._tokens.get(self._sign_in)

    async def exchange(self, space_id: str) -> IssuedToken:
        """The app's token exchanged for the token of its space `space_id` (`token_use=space`)."""
        grant = SpaceExchangeGrant(subject_token=await self.token(), space=space_id)
        return await self._server.grant(grant, what="the space's token")

    async def token_for(self, audience: str) -> str:
        """The app's token exchanged for a service by audience, renewed shortly before expiry."""
        if audience not in self._service_tokens:
            self._service_tokens[audience] = TokenCache(
                lambda: self.clock(), renew_before=lambda: self.RENEW_BEFORE
            )
        return await self._service_tokens[audience].get(
            lambda: self._exchange_for_service(audience)
        )

    async def _exchange_for_service(self, audience: str) -> IssuedToken:
        grant = ServiceTokenExchangeGrant(subject_token=await self.token(), audience=audience)
        return await self._server.grant(grant, what=f"a token for {audience}")

    async def request(
        self,
        method: str,
        path: str,
        *,
        what: str,
        params: Mapping[str, Any] | None = None,
        json: BaseModel | None = None,
    ) -> httpx.Response:
        """A call to igni server as this app, retried once with a fresh token on a 401."""
        response = await self._server.call(
            method, path, what=what, bearer=await self.token(), params=params, json=json
        )
        if response.status_code != 401:
            return response
        await self._tokens.forget()
        return await self._server.call(
            method, path, what=what, bearer=await self.token(), params=params, json=json
        )

    @property
    def approvals(self) -> ApprovalPolicies:
        """How the tool calls in this app's VMs are approved: the policy its org admin sets."""
        return ApprovalPolicies(self)

    @property
    def spaces(self) -> Spaces:
        """This app's spaces: its end users, each a producer with an igni of its own."""
        return Spaces(self)

    async def aclose(self) -> None:
        await self._server.aclose()

    async def __aenter__(self) -> App:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.aclose()

    async def _sign_in(self) -> IssuedToken:
        grant = ClientCredentialsGrant(client_assertion=await self._assertion())
        return await self._server.grant(grant, what="the app's token")

    async def _assertion(self) -> str:
        now = int(self.clock())
        return self._key.sign(
            ClientAssertion(
                iss=self.app_id,
                sub=self.app_id,
                aud=await self._server.issuer(),
                iat=now,
                exp=now + self.ASSERTION_LIFETIME,
                jti=uuid.uuid4().hex,
            )
        )
