"""`ext.service`: this extension's own service, as the signed-in person.

An `httpx.AsyncClient` whose paths are relative to the service and whose
every request carries the person's token for it — fetched from the igni
host, renewed before it expires, retried once on a 401
(`igni_extension.tokens`). Two more ways to reach the same service:

* `ext.service.anonymous` — the same service with no token, for what
  anyone may read: a public link, a health check. A request through it
  never asks the host for a token, so it works when nobody is signed in.
* `ext.service.websocket(path)` — a WebSocket to the service, opened
  with the person's token in its `Authorization` header:

      async with ext.service.websocket("/v1/rooms/runbook") as room:
          await room.send(json.dumps({"hello": "room"}))
          async for frame in room: ...

`ext.tokens.token()` is the token itself, for a client this does not
cover; `ext.tokens.signed_in` says whose it was.
"""

from __future__ import annotations

from types import TracebackType
from typing import TYPE_CHECKING, Any

import httpx
from websockets.asyncio.client import ClientConnection, connect

from igni_extension.caller import Caller
from igni_extension.clock import Clock
from igni_extension.environment import ServiceEndpoint
from igni_extension.errors import NotConfigured
from igni_extension.tokens import HostTokenAuth, HostTokens

if TYPE_CHECKING:
    from igni_extension.telemetry import ExtensionTelemetry


class ServiceWebSocket:
    """`async with ext.service.websocket(path) as socket:` — opened as the person."""

    def __init__(
        self,
        url: str,
        tokens: HostTokens,
        options: dict[str, Any],
        telemetry: ExtensionTelemetry | None = None,
    ) -> None:
        self.url = url
        """The socket's address on the service: `ws://` or `wss://`."""
        self._tokens = tokens
        self._options = options
        self._telemetry = telemetry
        self._socket: ClientConnection | None = None

    async def __aenter__(self) -> ClientConnection:
        token = await self._tokens.token()
        options = dict(self._options)
        given = dict(options.pop("additional_headers", None) or {})
        headers = {name: value for name, value in given.items() if name.lower() != "authorization"}
        headers["Authorization"] = f"Bearer {token}"
        if self._telemetry is not None:
            self._telemetry.inject(headers)
        self._socket = await connect(self.url, additional_headers=headers, **options)
        return self._socket

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        if self._socket is not None:
            await self._socket.close()
            self._socket = None


class ServiceClient(httpx.AsyncClient):
    """`ext.service`: the extension's service, as the signed-in person.

    Args:
        base_url: The service's base URL, as igni set it: `http://service.test`.
        tokens: The person's tokens for the service, which every request carries.
        transport: The HTTP transport the service is reached through, so a test can answer it.
        timeout: Seconds to wait for the service before giving up.
        telemetry: Where a span for every call goes, with `traceparent` sent to the
            service; nowhere when `None`.
    """

    def __init__(
        self,
        *,
        base_url: str,
        tokens: HostTokens,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: float = 30.0,
        telemetry: ExtensionTelemetry | None = None,
    ) -> None:
        super().__init__(
            base_url=base_url,
            auth=HostTokenAuth(tokens),
            transport=transport,
            timeout=timeout,
        )
        self._tokens = tokens
        self._transport_override = transport
        self._timeout_seconds = timeout
        self._telemetry = telemetry
        if telemetry is not None:
            telemetry.instrument_client(self)
        self._anonymous: httpx.AsyncClient | None = None
        self._for: dict[str, ServiceClient] = {}

    def for_(self, caller: Caller) -> ServiceClient:
        """The same service, as `caller`: what a tool acting for someone uses.

        The token is fetched from the host for that caller, and kept apart
        from every other caller's. The service sees exactly who the call
        is for, as it checks every token.

        Args:
            caller: The producer the service is reached as: the person a tool was handed.
        """
        found = self._for.get(caller.ref)
        if found is None:
            found = ServiceClient(
                base_url=str(self.base_url),
                tokens=self._tokens.for_(caller),
                transport=self._transport_override,
                timeout=self._timeout_seconds,
                telemetry=self._telemetry,
            )
            self._for[caller.ref] = found
        return found

    @property
    def anonymous(self) -> httpx.AsyncClient:
        """The same service, with no token: for what anyone may read."""
        if self._anonymous is None:
            self._anonymous = httpx.AsyncClient(
                base_url=self.base_url,
                transport=self._transport_override,
                timeout=self._timeout_seconds,
            )
            if self._telemetry is not None:
                self._telemetry.instrument_client(self._anonymous)
        return self._anonymous

    def websocket(self, path: str, **options: Any) -> ServiceWebSocket:
        """A WebSocket to `path` on the service, with the person's token.

        `options` go to `websockets.asyncio.client.connect`.

        Args:
            path: The path on the service, relative to its base URL: `/v1/rooms/runbook`.
            options: The options the WebSocket connection takes, as
                `websockets.asyncio.client.connect` spells them.
        """
        base = str(self.base_url).rstrip("/")
        if base.startswith("https://"):
            base = "wss://" + base[len("https://") :]
        elif base.startswith("http://"):
            base = "ws://" + base[len("http://") :]
        return ServiceWebSocket(
            f"{base}/{path.lstrip('/')}", self._tokens, options, self._telemetry
        )

    async def aclose(self) -> None:
        """Close this client, and the clients `for_(caller)` made."""
        for client in self._for.values():
            await client.aclose()
        self._for.clear()
        if self._anonymous is not None:
            await self._anonymous.aclose()
            self._anonymous = None
        await super().aclose()


class ServiceAccess:
    """The extension's `ServiceClient`, opened on first use and closed with the extension."""

    def __init__(
        self,
        extension_id: str,
        endpoint: ServiceEndpoint,
        *,
        token_transport: httpx.AsyncBaseTransport | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        clock: Clock | None = None,
        telemetry: ExtensionTelemetry | None = None,
    ) -> None:
        self._extension_id = extension_id
        self._endpoint = endpoint
        self.tokens = HostTokens(endpoint, transport=token_transport, clock=clock)
        """The person's tokens for the service, which the client attaches."""
        self._transport = transport
        self._telemetry = telemetry
        self._client: ServiceClient | None = None

    @property
    def client(self) -> ServiceClient:
        """`NotConfigured` when the process was not started with its service's URL."""
        if self._client is None:
            if not self._endpoint.configured:
                raise NotConfigured(
                    f"{self._extension_id} was not started with its service's URL "
                    "(IGNI_SERVICE_URL)"
                )
            self._client = ServiceClient(
                base_url=self._endpoint.url,
                tokens=self.tokens,
                transport=self._transport,
                telemetry=self._telemetry,
            )
        return self._client

    async def aclose(self) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None


__all__ = ["ServiceAccess", "ServiceClient", "ServiceWebSocket"]
