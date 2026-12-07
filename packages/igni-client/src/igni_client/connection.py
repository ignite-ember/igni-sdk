"""One connection to igni's socket: requests out, messages routed back.

igni sends every message to every client attached to it — a person's
open window as much as this client — so nothing here assumes a message
is for us. Replies are matched by the `id` of the request they answer;
everything else goes to whoever is listening, filtered by session above.

What can happen to the socket, and what this does about it:

* **igni moved** (Fleet only). When a node drains or fails, the gateway
  wakes the VM elsewhere and reconnects behind us: the socket stays open
  and a second `welcome` arrives. Runs and calls in flight end with
  `RunInterrupted` — they may or may not have finished — and the client
  re-attaches its sessions.
* **The token runs out** (Fleet only). The gateway closes a socket when
  the token it was opened with runs out — an app's lasts ten minutes. A
  gateway that says how long the socket has (`igni_client.reauth`) is sent
  a fresh token on the open socket a minute before (`REAUTH_BEFORE`), so
  the socket, and every run on it, goes on.
* **No room yet** (Fleet only). When Fleet has no room for the VM, a client
  that offered `igni.queue.v1` is held on the socket and told where it
  stands with `queued` frames (`igni_client.queue`) until igni's `welcome`;
  each frame gives the `welcome` another `WELCOME_TIMEOUT`. A close `1013
  queue_timeout` — the organisation's longest wait passed — is final
  (`QueueTimedOut`).
* **The socket closed.** For Fleet, the gateway's `1013` ("busy, retry")
  and `1011` and a dropped line are opened again, with a fresh token,
  backing off (with jitter, and at least as long as a `Retry-After` asks). `1008` — not an active producer, or the licence — is final
  (`NotAllowed`; `GroupIsLocalOnly` when its reason is `group_local_only`),
  except `1008 token_expired`: the gateway closes a socket when its token
  runs out, and it is opened again with a fresh one. Calls in flight end
  with `RunInterrupted`; runs do not: once the socket is open again and the
  sessions attached, each run is followed on if igni says it is still going
  (`igni_client.runs`). A local igni that closed has stopped (`Unavailable`).
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from collections.abc import Awaitable, Callable
from typing import Any

from pydantic import BaseModel
from websockets.asyncio.client import ClientConnection
from websockets.exceptions import WebSocketException

from igni_client.api import NOT_FOR_CLIENTS
from igni_client.backoff import Backoff
from igni_client.errors import (
    GROUP_LOCAL_ONLY,
    TOKEN_EXPIRED,
    AuthError,
    GroupIsLocalOnly,
    IgniClientError,
    NotAllowed,
    QueueTimedOut,
    RpcError,
    RunInterrupted,
    Unavailable,
    reason_token,
)
from igni_client.events import parse_event
from igni_client.lifecycle import Lifecycle, Link
from igni_client.models import (
    RpcRequest,
    RpcResponse,
    VmCredentialPush,
    VmCredentialState,
    Welcome,
)
from igni_client.queue import QUEUE_TIMEOUT, QUEUED, QueueState
from igni_client.reauth import GatewayReauth, Reauthenticated, expires_in
from igni_client.routing import Router
from igni_client.targets import Fleet, Target
from igni_client.wire import Event, to_wire

#: Re-exported: igni-core's protocol test reads it from here.
__all__ = ["REFUSED_METHODS", "Connection"]

logger = logging.getLogger(__name__)

#: igni's methods a client never sends: an extension page's and the platform's.
REFUSED_METHODS: frozenset[str] = frozenset(NOT_FOR_CLIENTS)

#: `Connection.ask`'s timeout when none is given: `Connection.RPC_TIMEOUT`.
DEFAULT_TIMEOUT = -1.0

#: What an igni in a VM answers before Fleet has bound it to its producer.
UNBOUND = "igni is not bound to a producer yet; retry shortly"

#: Close codes the gateway sends.
BUSY, NOT_A_PRODUCER, FAILED = 1013, 1008, 1011

Resync = Callable[[], Awaitable[None]]
#: Told each new `QueueState` while Fleet holds the connection for room.
OnQueued = Callable[[QueueState], None]


class Connection:
    """igni's socket, kept open. `router` hands out what comes back."""

    #: How long the first `welcome` may take — a VM may be resuming behind it.
    WELCOME_TIMEOUT = 45.0
    #: How long a call waits for its answer.
    RPC_TIMEOUT = 60.0
    #: How often an unbound VM is asked again, and for how long.
    UNBOUND_RETRY_SECONDS = 1.0
    UNBOUND_RETRIES = 30
    #: How long before the gateway would close the socket it is sent a fresh token.
    REAUTH_BEFORE = 60.0
    #: A re-authentication that did not move the close is tried again this much later, while there is time.
    REAUTH_RETRY = 10.0

    def __init__(
        self, target: Target, backoff: Backoff, router: Router, *, queue: bool = True
    ) -> None:
        self.target = target
        self.client_id = ""
        self.backoff = backoff
        self.router = router
        #: Whether a Fleet connection offers `igni.queue.v1`, to be told while it waits for room.
        self.queue = queue
        #: Where the wake stands in Fleet's queue, or `None` when it is not waiting.
        self.queue_state: QueueState | None = None
        self._on_queued: list[OnQueued] = []
        self._lifecycle = Lifecycle()
        self._resync: list[Resync] = []
        self._tasks: set[asyncio.Task[Any]] = set()
        #: What igni last said of its VM's own credential, or `None` before it said anything.
        self.vm_credential: VmCredentialState | None = None

    # ── Lifecycle ──

    async def open(self) -> None:
        """Open the socket and wait for igni's `welcome`.

        Fleet may answer "busy, retry" while it finds room for the VM; that
        is tried again, backing off. A refused credential or a producer that
        is not active is not.
        """
        attempt = 0
        while True:
            try:
                await self._open_once()
                return
            except (AuthError, NotAllowed, QueueTimedOut):
                raise
            except Unavailable as exc:
                if not self.target.reconnects or attempt >= self.backoff.attempts:
                    raise
                await asyncio.sleep(self.backoff.delay(attempt, exc.retry_after))
                attempt += 1

    async def close(self) -> None:
        link = self._lifecycle.close()
        if link is not None:
            await self._hang_up(link.socket)
            if link.reader is not None:
                link.reader.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await link.reader
        for task in list(self._tasks):
            task.cancel()
        self._fail_all(Unavailable("the client was closed"))
        await self.target.aclose()

    def on_resync(self, callback: Resync) -> None:
        """Run `callback` after igni moved or the socket was opened again."""
        self._resync.append(callback)

    def on_queued(self, callback: OnQueued) -> None:
        """Call `callback` with each new `QueueState` while Fleet holds the connection for room."""
        self._on_queued.append(callback)

    async def _open_target(self) -> ClientConnection:
        if isinstance(self.target, Fleet):
            return await self.target.open(queue=self.queue)
        return await self.target.open()

    async def _open_once(self) -> None:
        link = Link(await self._open_target())
        self._lifecycle.opening(link)
        link.reader = asyncio.create_task(self._read(link))
        try:
            welcome = await self._welcome(link)
        except TimeoutError as exc:
            await self._hang_up(link.socket)
            raise Unavailable(f"{self.target.describe()} did not say welcome") from exc
        except IgniClientError:
            await self._hang_up(link.socket)
            raise
        self.client_id = welcome.client_id
        self._lifecycle.opened()
        seconds = expires_in(link.socket)
        if seconds is not None and isinstance(self.target, Fleet):
            self._spawn(self._keep_authenticated(link, self.target, seconds))

    async def _welcome(self, link: Link) -> Welcome:
        """igni's `welcome` on `link`; `TimeoutError` after `WELCOME_TIMEOUT` with no word from the gateway."""
        loop = asyncio.get_running_loop()
        while True:
            remaining = link.heard_at + self.WELCOME_TIMEOUT - loop.time()
            if remaining <= 0:
                raise TimeoutError
            try:
                return await asyncio.wait_for(asyncio.shield(link.welcomed), remaining)
            except TimeoutError:
                continue  # a `queued` frame may have moved `heard_at`; the loop decides

    async def _hang_up(self, socket: ClientConnection) -> None:
        try:
            await socket.close()
        except (OSError, WebSocketException) as exc:
            logger.info("igni-client: closing the socket to %s: %s", self.target.describe(), exc)

    # ── Sending ──

    async def send(self, frame: BaseModel) -> None:
        """Send one message, waiting for the socket if it is being opened again."""
        socket = await self._lifecycle.socket(self.WELCOME_TIMEOUT, self.target.describe())
        try:
            await socket.send(to_wire(frame))
        except (OSError, WebSocketException) as exc:
            raise Unavailable(f"{self.target.describe()} went away: {exc}") from exc

    async def ask(
        self,
        method: str,
        args: dict[str, Any] | None = None,
        *,
        session_id: str = "",
        timeout: float | None = DEFAULT_TIMEOUT,
        request_id: str = "",
        reply: str = "rpc_response",
    ) -> Event:
        """Call `method` with `args` and return igni's answer as it came.

        The answer is usually an `RpcResponse` (whose error raises the
        `RpcError` it is here), but some methods answer with a message of
        their own — `get_status` with a `StatusUpdate` — and that message is
        returned as it is. `timeout` is how long to wait for it — `None`
        for as long as it takes, `RPC_TIMEOUT` when left out. `request_id`
        is the id to send the call as; one is made when it is left out.
        `reply` is what the answer looks like: `rpc_response` or `message`.
        """
        if method in REFUSED_METHODS:
            raise ValueError(f"{method} is not a client's to send")
        wait = self.RPC_TIMEOUT if timeout == DEFAULT_TIMEOUT else timeout
        for _ in range(self.UNBOUND_RETRIES):
            sent_as = request_id or self.router.new_id("rpc")
            envelope = {"session_id": session_id} if session_id else {}
            request = RpcRequest.model_validate(
                {"id": sent_as, "method": method, "args": args or {}, **envelope}
            )
            reply_frame = await self._exchange(request, sent_as, method, wait, reply)
            if isinstance(reply_frame, RpcResponse) and reply_frame.error:
                if reply_frame.error == UNBOUND:
                    await asyncio.sleep(self.UNBOUND_RETRY_SECONDS)
                    continue
                raise RpcError.of(method, reply_frame.error, reply_frame.code)
            return reply_frame
        raise Unavailable(f"{self.target.describe()} was not bound to its producer in time")

    async def exchange(self, frame: BaseModel, request_id: str, what: str) -> Event:
        """Send `frame` and return the first message igni answers it with, by `request_id`."""
        return await self._exchange(frame, request_id, what, self.RPC_TIMEOUT, "message")

    async def _exchange(
        self,
        frame: BaseModel,
        request_id: str,
        what: str,
        timeout: float | None,
        reply: str = "rpc_response",
    ) -> Event:
        answer = self.router.expect(request_id, reply)
        try:
            await self.send(frame)
            return await asyncio.wait_for(answer, timeout)
        except TimeoutError as exc:
            raise Unavailable(f"{what} got no answer from {self.target.describe()}") from exc
        finally:
            self.router.forget(request_id)

    # ── Keeping the socket's token current ──

    async def _keep_authenticated(self, link: Link, fleet: Fleet, seconds: int) -> None:
        """Send the gateway a fresh token before it closes `link`, for as long as it is in use.

        A token that does not move the close — the token source handed the
        same one again, or the gateway refused it — is tried again
        `REAUTH_RETRY` later while there is time; a token source that
        refuses (`AuthError`: the app's key revoked) is not. Either way the
        gateway then closes the socket at the token's end and it is opened
        again as after any drop — or, refused, not.
        """
        loop = asyncio.get_running_loop()
        closes_at = loop.time() + seconds
        attempt_at = closes_at - self.REAUTH_BEFORE
        where = self.target.describe()
        while True:
            await asyncio.sleep(max(0.0, attempt_at - loop.time()))
            if not self._lifecycle.live(link):
                return
            try:
                granted = await self._reauthenticate(await fleet.auth.token())
            except AuthError as exc:
                logger.warning(
                    "igni-client: no fresh token for %s (%s); it closes when its token runs out",
                    where,
                    exc,
                )
                return
            except IgniClientError as exc:
                logger.info("igni-client: re-authenticating to %s: %s", where, exc)
                granted = None
            now = loop.time()
            # The gateway counts whole seconds, so the same token again can seem a second
            # longer; a fresh one moves the close by the time since the last.
            if granted is not None and now + granted > closes_at + min(1.0, granted / 4):
                closes_at = now + granted
                attempt_at = closes_at - self.REAUTH_BEFORE
                continue
            attempt_at = now + self.REAUTH_RETRY
            if attempt_at >= closes_at:
                return

    async def _reauthenticate(self, token: str) -> int | None:
        """Hand the gateway `token` on the open socket: the seconds it now has, or `None` when refused."""
        request_id = self.router.new_id("reauth")
        reply = await self._exchange(
            GatewayReauth(id=request_id, token=token),
            request_id,
            "re-authenticating the socket",
            self.RPC_TIMEOUT,
        )
        if not isinstance(reply, RpcResponse) or reply.error:
            error = getattr(reply, "error", "") or reply.type
            logger.info("igni-client: %s refused a fresh token: %s", self.target.describe(), error)
            return None
        return Reauthenticated.model_validate(reply.result).expires_in

    # ── Reading ──

    async def _read(self, link: Link) -> None:
        where = self.target.describe()
        try:
            async for raw in link.socket:
                try:
                    decoded = json.loads(raw)
                except ValueError:
                    logger.warning("igni-client: %s sent a message that is not JSON", where)
                    continue
                if not isinstance(decoded, dict):
                    logger.warning("igni-client: %s sent a message that is not an object", where)
                    continue
                if decoded.get("type") == QUEUED:
                    self._queued(link, decoded)
                    continue
                self._route(parse_event(decoded))
        except WebSocketException as exc:
            logger.info("igni-client: reading from %s stopped: %s", where, exc)
        finally:
            if self._lifecycle.lost(link):
                self._set_queue_state(None)
                if not link.welcomed.done():
                    # Closed before igni said welcome: whoever is opening it decides.
                    link.welcomed.set_exception(self._close_error(link))
                else:
                    self._spawn(self._closed(link))

    def _queued(self, link: Link, frame: dict[str, Any]) -> None:
        """The gateway holds `link` for room: note where it stands, and give `welcome` more time."""
        link.heard_at = asyncio.get_running_loop().time()
        state = QueueState.of_frame(frame)
        if state is None:
            logger.warning(
                "igni-client: %s sent a queued frame it could not read", self.target.describe()
            )
            return
        link.queue = state
        if self._lifecycle.link is link:
            self._set_queue_state(state)

    def _set_queue_state(self, state: QueueState | None) -> None:
        """Keep `state`, telling each `on_queued` callback when it is a new one."""
        changed = state is not None and state != self.queue_state
        self.queue_state = state
        if not changed:
            return
        assert state is not None
        for callback in list(self._on_queued):
            try:
                callback(state)
            except Exception:  # a caller's callback failing must not stop the socket
                logger.exception("igni-client: an on_queued callback failed")

    def _close_error(self, link: Link) -> IgniClientError:
        socket = link.socket
        code, reason = socket.close_code, socket.close_reason or ""
        where = self.target.describe()
        if self._token_expired(socket):
            return Unavailable(f"{where} closed the connection as its token expired: {reason}")
        if code == NOT_A_PRODUCER and reason_token(reason) == GROUP_LOCAL_ONLY:
            return GroupIsLocalOnly(
                f"{where} closed the connection: the person's group runs igni only on "
                f"their own computer ({reason}); use the local igni"
            )
        if code == NOT_A_PRODUCER:
            return NotAllowed(f"{where} closed the connection: {reason or 'not allowed'}")
        if code == BUSY and reason_token(reason) == QUEUE_TIMEOUT:
            return QueueTimedOut(
                f"{where} found no room for the VM in time ({reason})", state=link.queue
            )
        if code == BUSY:
            return Unavailable(f"{where} is busy; retry ({reason or 'busy'})")
        return Unavailable(f"{where} closed the connection ({code}): {reason}")

    def _route(self, event: Event) -> None:
        if isinstance(event, VmCredentialPush):
            self.vm_credential = event.payload
        if not isinstance(event, Welcome):
            self.router.deliver(event)
            return
        self._set_queue_state(None)
        welcomed = self._lifecycle.pending_welcome()
        if welcomed is not None:
            welcomed.set_result(event)
            return
        # igni moved behind the gateway: a new igni, the same socket.
        self.client_id = event.client_id
        self.router.interrupt(
            RunInterrupted("igni moved while this was going; it may have finished")
        )
        self._spawn(self._run_resync())

    async def _closed(self, link: Link) -> None:
        socket = link.socket
        code = socket.close_code
        where = self.target.describe()
        error = self._close_error(link)
        final = code == NOT_A_PRODUCER and not self._token_expired(socket)
        if final or isinstance(error, QueueTimedOut) or not self.target.reconnects:
            self._fail(error)
            return
        # Calls in flight end; runs go on in igni, and are followed on once it is open again.
        self.router.suspend(
            RunInterrupted(f"the connection to {where} dropped ({code}); it may have finished")
        )
        waits: float | None = None
        for attempt in range(self.backoff.attempts):
            await asyncio.sleep(self.backoff.delay(attempt, waits))
            try:
                await self._open_once()
            except (AuthError, NotAllowed, QueueTimedOut) as exc:
                self._fail(exc)
                return
            except IgniClientError as exc:
                logger.info("igni-client: reconnecting to %s (%d): %s", where, attempt + 1, exc)
                waits = exc.retry_after if isinstance(exc, Unavailable) else None
                continue
            await self._run_resync()
            self.router.resume()
            return
        self._fail(Unavailable(f"{where} could not be reached again after it closed ({code})"))

    @staticmethod
    def _token_expired(socket: ClientConnection) -> bool:
        """The gateway closed it because its token ran out: opening again takes a fresh one."""
        reason = socket.close_reason or ""
        return socket.close_code == NOT_A_PRODUCER and reason_token(reason) == TOKEN_EXPIRED

    async def _run_resync(self) -> None:
        for callback in list(self._resync):
            try:
                await callback()
            except IgniClientError as exc:
                logger.warning("igni-client: re-attaching after a move failed: %s", exc)

    def _fail(self, error: IgniClientError) -> None:
        """It will not open again: say so to everything waiting, and to everything sent from now on."""
        self._lifecycle.failed(error)
        self._fail_all(error)

    def _fail_all(self, error: IgniClientError) -> None:
        self.router.interrupt(error)
        welcomed = self._lifecycle.pending_welcome()
        if welcomed is not None:
            welcomed.set_exception(error)

    def _spawn(self, coro: Awaitable[None]) -> None:
        task = asyncio.ensure_future(coro)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
