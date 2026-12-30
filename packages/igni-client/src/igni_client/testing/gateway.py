"""Fleet's gateway in front of the fake: bearer tokens on `/v1/connect`, `/v1/me`, `/v1/commands` and `/v1/sign-in`.

A person whose group runs igni only on the desktop (`local_only`) is
refused as the gateway refuses them: a connection is closed with `1008
group_local_only`, a sign-in or a command answered `403`.

With `lifetime` set, every connection lives that many seconds on its token,
as the gateway's do on a token's `exp`: it is closed `1008 token_expired`
then, unless the client sent a fresh token on it (`gateway_reauth`) — the
upgrade says how long it has, `X-Igni-Gateway-Expires-In`. `reauth=False`
plays a gateway from before re-authentication: it says nothing and closes
at the end all the same.

A person's further spaces are `spaces`, each space's id to its owner: a
connection or a sign-in with `space=<id>` is the owner's alone (`403
not_your_space`, or `not_a_person` for an app's token), and `opened` is the
producer every connection reached.

It speaks Fleet's queue too (`igni_client.queue`): `hold_next(frames)` holds
the next connection that offers `igni.queue.v1` with those `queued` frames
before igni's `welcome` — or before a `1013 queue_timeout` with
`ends="timeout"` — and closes one that does not offer it `1013 busy, retry`,
as the gateway does an old client. `answer_busy(path, body)` answers the next
handshake or HTTP call on `path` `503 busy` with `Retry-After`;
`queued_lines` are streamed by `/v1/commands` before the VM wakes; and
`offered` is every handshake's subprotocols.
"""

from __future__ import annotations

import itertools
import json
from collections.abc import Awaitable, Callable
from http import HTTPStatus
from typing import Literal
from urllib.parse import parse_qs, urlsplit

import httpx
from pydantic import BaseModel, JsonValue, ValidationError
from websockets.asyncio.server import ServerConnection
from websockets.http11 import Request, Response

from igni_client.commands.models import CommandOutput, CommandRecord, Me, VmState, Wake
from igni_client.commands.wire import (
    CommandAccepted,
    CommandDone,
    CommandRequest,
    GatewayErrorBody,
    OutputLine,
    VmWoken,
)
from igni_client.queue import QUEUE_SUBPROTOCOL
from igni_client.targets import SPACE_ID

CONNECT_PATH = "/v1/connect"
#: How the gateway closes a connection whose token ran out.
TOKEN_EXPIRED_REASON = "token_expired: your token expired; connect again with a current one"  # noqa: S105 — a close reason, not a secret
#: What the gateway says, after its stable word, when a person's group runs igni only on the desktop.
LOCAL_ONLY_REASON = "group_local_only: your organisation runs igni on your computer"
#: How the gateway closes a queue-capable connection that waited the organisation's longest wait.
QUEUE_TIMEOUT_REASON = "queue_timeout: waited 5 minutes for room; try again later"
#: How the gateway closes a connection it found no room for in time.
BUSY_REASON = "busy, retry"


class QueueHold(BaseModel):
    """How the gateway holds one connection for room: the `queued` frames it sends, then how it ends.

    `ends` is `welcome` (placed: igni says welcome), `timeout` (closed `1013
    queue_timeout`) or `busy` (closed `1013 busy, retry`, as for a client
    that did not offer `igni.queue.v1`). `gap` is the seconds between frames.
    """

    frames: list[dict[str, JsonValue]] = []
    ends: Literal["welcome", "timeout", "busy"] = "welcome"
    gap: float = 0.0


class BusyAnswer(BaseModel):
    """A `503 busy` the gateway answers with: its body and its `Retry-After`."""

    body: dict[str, JsonValue]
    retry_after: int | None = 5


class SpaceRefusal(BaseModel):
    """How the gateway refuses a request that names a space the caller may not open."""

    status: HTTPStatus
    body: GatewayErrorBody

    @classmethod
    def of(cls, status: HTTPStatus, error: str, description: str) -> SpaceRefusal:
        return cls(status=status, body=GatewayErrorBody(error=error, error_description=description))


class PlayedCommand(BaseModel):
    """What a command played by the fake prints and exits with."""

    stdout: str = ""
    stderr: str = ""
    exit_code: int = 0

    def outputs(self) -> list[CommandOutput]:
        """What it writes, stdout first; a stream it leaves empty is not written."""
        written = [
            CommandOutput(stream="stdout", data=self.stdout.encode()),
            CommandOutput(stream="stderr", data=self.stderr.encode()),
        ]
        return [output for output in written if output.data]


class FakeGateway:
    """The gateway's checks and HTTP API. `tokens` maps each accepted bearer token to its producer (`kind:id`)."""

    def __init__(
        self,
        tokens: dict[str, str] | None = None,
        *,
        org: str = "org-acme",
        lifetime: float | None = None,
        reauth: bool = True,
    ) -> None:
        self.tokens = dict(tokens or {})
        self.org = org
        #: Seconds a connection lives on its token, or `None` for as long as it likes.
        self.lifetime = lifetime
        #: Whether a connection is told how long it has and takes a fresh token on the socket.
        self.reauth = reauth
        #: Every fresh token taken on an open connection, in order.
        self.reauthenticated: list[str] = []
        #: Every fresh token refused on an open connection, in order.
        self.reauth_refused: list[str] = []
        #: What a command run through the gateway prints, by command.
        self.commands: dict[str, PlayedCommand] = {}
        #: Every command run through the gateway, as it was asked.
        self.commands_run: list[CommandRequest] = []
        #: People (`person:<id>`) whose group runs igni only on the desktop.
        self.local_only: set[str] = set()
        #: People's further spaces: each one's id, and its owner (`person:<id>`).
        self.spaces: dict[str, str] = {}
        #: The producer each accepted `/v1/connect` reached, in order.
        self.opened: list[str] = []
        #: Each producer's VM as `/v1/me` reports it; one not here is running and signed in.
        self.vm_states: dict[str, VmState] = {}
        #: The credential state a sign-in leaves igni in.
        self.sign_in_state = "ready"
        #: Every producer signed in through `/v1/sign-in`, in order.
        self.signed_in: list[str] = []
        #: Run after each sign-in with the credential state: `FakeIgni` pushes it on `vm_credential`.
        self.on_sign_in: Callable[[str], Awaitable[None]] | None = None
        #: The subprotocols each `/v1/connect` handshake offered, in order.
        self.offered: list[list[str]] = []
        #: The `{"queued": …}` lines `/v1/commands` streams before the VM wakes.
        self.queued_lines: list[dict[str, JsonValue]] = []
        self._holds: list[QueueHold] = []
        self._busy: dict[str, list[BusyAnswer]] = {}
        self._ids = itertools.count(1)
        self._routes: dict[
            tuple[str, str], Callable[[httpx.Request, str], Awaitable[httpx.Response]]
        ] = {
            ("GET", "/v1/me"): self._me,
            ("POST", "/v1/commands"): self._run,
            ("POST", "/v1/sign-in"): self._sign_in,
        }

    def hold_next(
        self,
        frames: list[dict[str, JsonValue]],
        *,
        ends: Literal["welcome", "timeout", "busy"] = "welcome",
        gap: float = 0.0,
        count: int = 1,
    ) -> None:
        """Hold the next `count` connections for room: `frames` before they end as `ends` says."""
        self._holds.extend(QueueHold(frames=frames, ends=ends, gap=gap) for _ in range(count))

    def answer_busy(
        self,
        path: str,
        body: dict[str, JsonValue],
        *,
        retry_after: int | None = 5,
        count: int = 1,
    ) -> None:
        """Answer the next `count` handshakes or calls on `path` `503` with `body` and `Retry-After`."""
        answer = BusyAnswer(body=body, retry_after=retry_after)
        self._busy.setdefault(path, []).extend(answer for _ in range(count))

    def hold(self, request: Request) -> QueueHold | None:
        """How the connection upgraded for `request` is held for room, or `None` when there is room."""
        if not self._holds:
            return None
        hold = self._holds.pop(0)
        if QUEUE_SUBPROTOCOL not in self._offered(request):
            return QueueHold(ends="busy")
        return hold

    def _take_busy(self, path: str) -> BusyAnswer | None:
        waiting = self._busy.get(path)
        return waiting.pop(0) if waiting else None

    @staticmethod
    def _offered(request: Request) -> list[str]:
        return [
            p.strip()
            for value in request.headers.get_all("Sec-WebSocket-Protocol")
            for p in value.split(",")
            if p.strip()
        ]

    def refuse(self, connection: ServerConnection, request: Request) -> Response | None:
        """The socket's handshake: only `/v1/connect`, only with a token the gateway accepts."""
        if request.path.split("?")[0] != CONNECT_PATH:
            return connection.respond(HTTPStatus.NOT_FOUND, "not found\n")
        self.offered.append(self._offered(request))
        busy = self._take_busy(CONNECT_PATH)
        if busy is not None:
            response = connection.respond(HTTPStatus.SERVICE_UNAVAILABLE, json.dumps(busy.body))
            response.headers["Content-Type"] = "application/json"
            if busy.retry_after is not None:
                response.headers["Retry-After"] = str(busy.retry_after)
            return response
        producer = self.tokens.get(self._bearer(request.headers.get("Authorization", "")))
        if producer is None:
            body = GatewayErrorBody(
                error="invalid_token", error_description="the token was refused"
            )
            return connection.respond(
                HTTPStatus.UNAUTHORIZED, body.model_dump_json(exclude_none=True)
            )
        reached = self.reached(producer, urlsplit(request.path).query)
        if isinstance(reached, SpaceRefusal):
            return connection.respond(
                reached.status, reached.body.model_dump_json(exclude_none=True)
            )
        self.opened.append(reached)
        return None

    def reached(self, producer: str, query: str) -> str | SpaceRefusal:
        """The producer a request of `producer`'s with `query` is for: a space of theirs it names, or itself."""
        named = parse_qs(query, keep_blank_values=True).get("space")
        if named is None:
            return producer
        if not producer.startswith("person:"):
            return SpaceRefusal.of(
                HTTPStatus.FORBIDDEN,
                "not_a_person",
                "only a person's session opens one of their spaces",
            )
        if not SPACE_ID.fullmatch(named[0]):
            return SpaceRefusal.of(HTTPStatus.BAD_REQUEST, "bad_space", "not a space id")
        if self.spaces.get(named[0]) != producer:
            return SpaceRefusal.of(
                HTTPStatus.FORBIDDEN, "not_your_space", "you have no space by that id"
            )
        return f"space:{named[0]}"

    def close_on_open(self, request: Request) -> tuple[int, str] | None:
        """How the gateway ends a connection it upgraded: `1008 group_local_only` for a local-only person."""
        if (
            self.tokens.get(self._bearer(request.headers.get("Authorization", "")))
            in self.local_only
        ):
            return 1008, LOCAL_ONLY_REASON
        return None

    def expires_in(self, request: Request) -> float | None:
        """How long a connection upgraded for `request` lives on its token: `lifetime`, or `None`."""
        return self.lifetime

    def says_expiry(self) -> bool:
        """Whether the upgrade says how long the connection has: a gateway that takes `gateway_reauth`."""
        return self.lifetime is not None and self.reauth

    def reauthenticate(self, request: Request, token: str) -> bool:
        """Whether a connection upgraded for `request` takes `token`: a known token of the same producer."""
        if not self.reauth:
            return False
        opened_as = self.tokens.get(self._bearer(request.headers.get("Authorization", "")))
        taken = token in self.tokens and self.tokens[token] == opened_as
        (self.reauthenticated if taken else self.reauth_refused).append(token)
        return taken

    def transport(self) -> httpx.MockTransport:
        """The gateway's `/v1/me`, `/v1/commands` and `/v1/sign-in`, for an `httpx.AsyncClient`."""
        return httpx.MockTransport(self.handle)

    async def handle(self, request: httpx.Request) -> httpx.Response:
        producer = self.tokens.get(self._bearer(request.headers.get("Authorization", "")))
        if producer is None:
            return self._refusal(HTTPStatus.UNAUTHORIZED, GatewayErrorBody(error="invalid_token"))
        route = self._routes.get((request.method, request.url.path))
        if route is None:
            return self._refusal(HTTPStatus.NOT_FOUND, GatewayErrorBody(error="not_found"))
        busy = self._take_busy(request.url.path)
        if busy is not None:
            headers = {} if busy.retry_after is None else {"Retry-After": str(busy.retry_after)}
            return httpx.Response(HTTPStatus.SERVICE_UNAVAILABLE, json=busy.body, headers=headers)
        return await route(request, producer)

    def vm_state(self, producer: str) -> VmState:
        """`producer`'s VM as `/v1/me` reports it."""
        return self.vm_states.get(producer, VmState(state="running", signed_in=True))

    async def _me(self, request: httpx.Request, producer: str) -> httpx.Response:
        me = Me(
            producer=producer, org=self.org, group=None, expires_at=0, vm=self.vm_state(producer)
        )
        return httpx.Response(HTTPStatus.OK, json=me.model_dump(mode="json"))

    async def _sign_in(self, request: httpx.Request, producer: str) -> httpx.Response:
        if not producer.startswith("person:"):
            body = GatewayErrorBody(
                error="not_a_person", error_description="an app does not sign in"
            )
            return self._refusal(HTTPStatus.BAD_REQUEST, body)
        if producer in self.local_only:
            body = GatewayErrorBody(error="refused", error_description=LOCAL_ONLY_REASON)
            return self._refusal(HTTPStatus.FORBIDDEN, body)
        reached = self.reached(producer, request.url.query.decode())
        if isinstance(reached, SpaceRefusal):
            return self._refusal(reached.status, reached.body)
        producer = reached
        self.signed_in.append(producer)
        if self.sign_in_state == "ready":
            self.vm_states[producer] = VmState(state="running", signed_in=True)
        if self.on_sign_in is not None:
            await self.on_sign_in(self.sign_in_state)
        answer = {
            "producer": producer,
            "node": "n1",
            "how": "paused",
            "credential": {"state": self.sign_in_state, "message": ""},
        }
        return httpx.Response(HTTPStatus.OK, json=answer)

    async def _run(self, request: httpx.Request, producer: str) -> httpx.Response:
        try:
            asked = CommandRequest.model_validate_json(request.content or b"{}")
        except ValidationError as refused:
            body = GatewayErrorBody(detail=str(refused))
            return self._refusal(HTTPStatus.UNPROCESSABLE_ENTITY, body)
        self.commands_run.append(asked)
        if producer in self.local_only:
            body = GatewayErrorBody(error="refused", error_description=LOCAL_ONLY_REASON)
            return self._refusal(HTTPStatus.FORBIDDEN, body)
        # As igni server has it: a producer's own VM, and not a person's further spaces.
        if f"{asked.producer.kind}:{asked.producer.id}" != producer:
            return self._refusal(HTTPStatus.FORBIDDEN, GatewayErrorBody(detail="not your VM"))
        played = self.commands.get(asked.command, PlayedCommand(stdout=f"ran {asked.command}\n"))
        lines: list[BaseModel] = [
            CommandAccepted(
                command=CommandRecord(
                    command_id=f"c-{next(self._ids)}", command=asked.command, state="running"
                )
            ),
            VmWoken(woken=Wake(how="paused", node="n1", ms=12.345)),
            *(OutputLine.of(output) for output in played.outputs()),
            CommandDone(done=True, exit_code=played.exit_code, duration_ms=5),
        ]
        written = [line.model_dump_json(exclude_none=True) for line in lines]
        written[1:1] = [json.dumps(line) for line in self.queued_lines]
        content = "".join(line + "\n" for line in written)
        return httpx.Response(
            HTTPStatus.OK, content=content, headers={"content-type": "application/x-ndjson"}
        )

    @staticmethod
    def _bearer(header: str) -> str:
        return header.removeprefix("Bearer ").strip()

    @staticmethod
    def _refusal(status: HTTPStatus, body: GatewayErrorBody) -> httpx.Response:
        return httpx.Response(status, json=body.model_dump(mode="json", exclude_none=True))


__all__ = [
    "BUSY_REASON",
    "CONNECT_PATH",
    "LOCAL_ONLY_REASON",
    "QUEUE_TIMEOUT_REASON",
    "TOKEN_EXPIRED_REASON",
    "BusyAnswer",
    "FakeGateway",
    "PlayedCommand",
    "QueueHold",
    "SpaceRefusal",
]
