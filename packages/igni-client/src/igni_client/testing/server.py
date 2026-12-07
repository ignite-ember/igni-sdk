"""igni's socket on loopback: the handshake, a welcome per client, and every message broadcast.

A client that attaches after a `vm_credential` push is sent the state last
pushed, to it alone, as igni does: it would otherwise never learn that the
VM's own credential was refused.
"""

from __future__ import annotations

import asyncio
import contextlib
import itertools
import json
from collections.abc import Awaitable, Callable
from http import HTTPStatus
from typing import Any, Protocol

from pydantic import JsonValue
from websockets.asyncio.server import Server, ServerConnection, serve
from websockets.exceptions import ConnectionClosed
from websockets.http11 import Request, Response

from igni_client.models import (
    PushNotification,
    RpcResponse,
    VmCredentialPush,
    VmCredentialState,
    Welcome,
)
from igni_client.reauth import EXPIRES_IN_HEADER, GatewayReauth
from igni_client.targets import TOKEN_PROTOCOL_PREFIX
from igni_client.testing.gateway import (
    BUSY_REASON,
    QUEUE_TIMEOUT_REASON,
    TOKEN_EXPIRED_REASON,
    QueueHold,
)
from igni_client.testing.inbound import ClientFrame, Received, read_frame
from igni_client.wire import Event

SUBPROTOCOL = "igni.v1"
#: How the gateway closes a connection whose token ran out.
TOKEN_EXPIRED = (1008, TOKEN_EXPIRED_REASON)


class Handshake(Protocol):
    """Who may open the socket: a refusal for the request, or `None` to let it through."""

    def refuse(self, connection: ServerConnection, request: Request) -> Response | None: ...

    def close_on_open(self, request: Request) -> tuple[int, str] | None:
        """The close code and reason to end an upgraded connection with at once, or `None`."""
        ...

    def expires_in(self, request: Request) -> float | None:
        """How long a connection upgraded for `request` lives on its token, or `None` for ever."""
        ...

    def says_expiry(self) -> bool:
        """Whether the upgrade says how long it has (`X-Igni-Gateway-Expires-In`)."""
        ...

    def reauthenticate(self, request: Request, token: str) -> bool:
        """Whether a connection upgraded for `request` takes the fresh `token` sent on it."""
        ...

    def hold(self, request: Request) -> QueueHold | None:
        """How a connection upgraded for `request` is held for room before `welcome`, or `None`."""
        ...


class LocalHandshake:
    """A local igni's check: the per-launch token, offered as a subprotocol, when there is one."""

    def __init__(self, token: str | None) -> None:
        self.token = token

    def refuse(self, connection: ServerConnection, request: Request) -> Response | None:
        if self.token is None:
            return None
        offered = [
            p.strip()
            for value in request.headers.get_all("Sec-WebSocket-Protocol")
            for p in value.split(",")
        ]
        if f"{TOKEN_PROTOCOL_PREFIX}{self.token}" in offered:
            return None
        return connection.respond(HTTPStatus.FORBIDDEN, "Forbidden\n")

    def close_on_open(self, request: Request) -> tuple[int, str] | None:
        """A local igni ends no connection it let through."""
        return None

    def expires_in(self, request: Request) -> float | None:
        """A local igni's connections live as long as they like."""
        return None

    def says_expiry(self) -> bool:
        return False

    def reauthenticate(self, request: Request, token: str) -> bool:
        """A local igni takes no token on an open connection (it never sees a `gateway_reauth`)."""
        return False

    def hold(self, request: Request) -> QueueHold | None:
        """A local igni has no queue."""
        return None


#: Sends one message to the client that sent the frame being handled, and no other.
Reply = Callable[[Event], Awaitable[None]]
#: Handles one frame a client sent; `Reply` answers that client alone.
FrameHandler = Callable[[ClientFrame, Reply], Awaitable[None]]


class FakeSocket:
    """The socket clients attach to, and what Fleet does to it under them."""

    def __init__(self, handshake: Handshake, handler: FrameHandler, *, path: str = "") -> None:
        self._handshake = handshake
        self._handler = handler
        self._path = path
        #: Everything clients sent, in order.
        self.received: list[Received] = []
        #: How many connections were accepted.
        self.connections = 0
        #: The `vm_credential` state last pushed, which a client that attaches is sent; `None` before any.
        self.vm_credential: VmCredentialState | None = None
        self.port = 0
        self._server: Server | None = None
        self._clients: dict[ServerConnection, str] = {}
        self._ids = itertools.count(1)
        self._busy = 0
        self._tasks: set[asyncio.Task[Any]] = set()
        # When each connection is closed `token_expired`, on the loop's clock.
        self._closes_at: dict[ServerConnection, float] = {}

    @property
    def url(self) -> str:
        return f"ws://127.0.0.1:{self.port}{self._path}"

    async def start(self) -> None:
        self._server = await serve(
            self._serve,
            "127.0.0.1",
            0,
            compression=None,
            process_request=self._handshake.refuse,
            process_response=self._respond,
            select_subprotocol=lambda _conn, offered: next(
                (p for p in offered if p == SUBPROTOCOL), None
            ),
        )
        self.port = int(next(iter(self._server.sockets)).getsockname()[1])

    def _respond(
        self, connection: ServerConnection, request: Request, response: Response
    ) -> Response | None:
        """The upgrade's response: how long the connection has, where the gateway says so."""
        lifetime = self._handshake.expires_in(request)
        if lifetime is not None and self._handshake.says_expiry():
            response.headers[EXPIRES_IN_HEADER] = str(int(lifetime))
        return None

    async def stop(self) -> None:
        for task in list(self._tasks):
            task.cancel()
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()
            self._server = None

    # ── What happens to a connection ──

    async def move(self, queued: list[dict[str, JsonValue]] | None = None) -> None:
        """Fleet moved the VM: every client gets a new `welcome` on the socket it has.

        `queued` are `queued` frames sent first, as the gateway does while it
        waits for room for the VM elsewhere.
        """
        for socket in list(self._clients):
            for frame in queued or []:
                await self._send_raw(socket, frame)
            client_id = self._new_client_id()
            self._clients[socket] = client_id
            await self._send(socket, Welcome(client_id=client_id))

    async def drop(
        self,
        code: int = 1011,
        reason: str = "igni keeps going away",
        *,
        queued: list[dict[str, JsonValue]] | None = None,
    ) -> None:
        """Close every connection with `code`, after the `queued` frames given."""
        for socket in list(self._clients):
            for frame in queued or []:
                await self._send_raw(socket, frame)
            await socket.close(code, reason)

    def busy_next(self, count: int = 1) -> None:
        """Answer the next `count` connections "busy, retry" (`1013`), as the gateway does with no room."""
        self._busy = count

    async def broadcast(self, event: Event) -> None:
        """Send `event` to every client attached, as igni does."""
        for socket in list(self._clients):
            await self._send(socket, event)

    async def push(self, channel: str, payload: dict[str, Any], *, session_id: str = "") -> None:
        """Broadcast a push notification on `channel`, as igni's tools and handlers do.

        A `vm_credential` push is also kept, for each client that attaches later.
        """
        if channel == VmCredentialPush.model_fields["channel"].default:
            self.vm_credential = VmCredentialState.model_validate(payload)
        await self.broadcast(
            PushNotification(channel=channel, payload=payload, session_id=session_id)
        )

    # ── The socket ──

    async def _serve(self, socket: ServerConnection) -> None:
        self.connections += 1
        if self._busy > 0:
            self._busy -= 1
            await socket.close(1013, "busy, retry")
            return
        closing = self._handshake.close_on_open(socket.request) if socket.request else None
        if closing is not None:
            await socket.close(*closing)
            return
        hold = self._handshake.hold(socket.request) if socket.request else None
        if hold is not None and not await self._hold(socket, hold):
            return
        client_id = self._new_client_id()
        self._clients[socket] = client_id
        lifetime = self._handshake.expires_in(socket.request) if socket.request else None
        expiry: asyncio.Task[None] | None = None
        if lifetime is not None:
            self._closes_at[socket] = asyncio.get_running_loop().time() + lifetime
            expiry = asyncio.ensure_future(self._expire(socket))
        try:
            await self._send(socket, Welcome(client_id=client_id))
            if self.vm_credential is not None:
                await self._send(socket, VmCredentialPush(payload=self.vm_credential))
            with contextlib.suppress(ConnectionClosed):  # a client going away is not a failure
                async for raw in socket:
                    self._receive(socket, raw)
        finally:
            self._clients.pop(socket, None)
            self._closes_at.pop(socket, None)
            if expiry is not None:
                expiry.cancel()

    async def _hold(self, socket: ServerConnection, hold: QueueHold) -> bool:
        """Send `hold`'s `queued` frames; whether the connection goes on to `welcome`."""
        for index, frame in enumerate(hold.frames):
            if index and hold.gap:
                await asyncio.sleep(hold.gap)
            await self._send_raw(socket, frame)
        if hold.ends == "timeout":
            await socket.close(1013, QUEUE_TIMEOUT_REASON)
            return False
        if hold.ends == "busy":
            await socket.close(1013, BUSY_REASON)
            return False
        return True

    async def _expire(self, socket: ServerConnection) -> None:
        """Close `socket` `token_expired` at its deadline, which a fresh token moves."""
        loop = asyncio.get_running_loop()
        while (closes_at := self._closes_at.get(socket)) is not None:
            if loop.time() >= closes_at:
                await socket.close(*TOKEN_EXPIRED)
                return
            await asyncio.sleep(closes_at - loop.time())

    async def _reauthenticate(self, socket: ServerConnection, frame: GatewayReauth) -> None:
        """The gateway's answer to a fresh token on `socket`: igni never sees it."""
        request = socket.request
        lifetime = self._handshake.expires_in(request) if request else None
        if request is None or lifetime is None:
            return
        if self._handshake.reauthenticate(request, frame.token):
            self._closes_at[socket] = asyncio.get_running_loop().time() + lifetime
            answer = RpcResponse(id=frame.id, result={"expires_in": int(lifetime)})
        else:
            answer = RpcResponse(id=frame.id, error="the token was refused", code="refused")
        await self._send(socket, answer)

    def _receive(self, socket: ServerConnection, raw: str | bytes) -> None:
        try:
            frame = read_frame(raw)
        except ValueError:  # not a message igni reads: igni passes it over too
            return
        if isinstance(frame, GatewayReauth) and self._handshake.says_expiry():
            self._spawn(self._reauthenticate(socket, frame))
            return
        self.received.append(Received(client_id=self._clients.get(socket, ""), frame=frame))

        async def reply(event: Event) -> None:
            await self._send(socket, event)

        self._spawn(self._handler(frame, reply))

    def _spawn(self, coro: Awaitable[None]) -> None:
        task = asyncio.ensure_future(coro)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def _new_client_id(self) -> str:
        return f"ws-{next(self._ids)}"

    @staticmethod
    async def _send_raw(socket: ServerConnection, frame: dict[str, JsonValue]) -> None:
        with contextlib.suppress(ConnectionClosed):
            await socket.send(json.dumps(frame))

    @staticmethod
    async def _send(socket: ServerConnection, event: Event) -> None:
        with contextlib.suppress(ConnectionClosed):  # it left; the broadcast goes on
            await socket.send(event.model_dump_json(by_alias=True))


__all__ = ["FakeSocket", "FrameHandler", "Handshake", "LocalHandshake", "Reply"]
