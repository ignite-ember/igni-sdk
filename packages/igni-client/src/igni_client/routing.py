"""Where each message from igni goes: the call waiting for it, a run's stream, every listener.

igni sends every message to every client attached to it, so nothing here
assumes a message is for us: a reply is matched by the `id` of the
request it answers, and everything goes to whoever listens.
"""

from __future__ import annotations

import asyncio
import collections
import contextlib
import itertools
import secrets

from igni_client.errors import IgniClientError
from igni_client.wire import Event


class Interruption:
    """Put on a stream's queue when its run can no longer be followed."""

    def __init__(self, error: IgniClientError) -> None:
        self.error = error


class Suspension:
    """Put on a stream's queue when the socket dropped and is being opened again.

    The run goes on in igni; what igni sends while the socket is down is
    lost. `Resumption` follows once it is open again and its sessions are
    attached, or an `Interruption` when it will not open again.
    """


class Resumption:
    """Put on a stream's queue once the socket is open again and its sessions are attached."""


#: What a stream's queue holds: igni's messages, and what happened to the socket under them.
type StreamItem = Event | Interruption | Suspension | Resumption


class Router:
    """The requests in flight, the streams open and the listeners, by request id."""

    #: How many of the latest requests' ids `asked` remembers.
    ASKED_KEPT = 1024

    def __init__(self) -> None:
        # igni sends every client's messages to every client: a request id
        # carries this router's own tag, so another client's never matches it.
        self._tag = secrets.token_hex(4)
        self._ids = itertools.count(1)
        self._waiting: dict[str, asyncio.Future[Event]] = {}
        self._replies: dict[str, str] = {}
        self._streams: dict[str, asyncio.Queue[StreamItem]] = {}
        # The session each stream is about, where its opener said: a paused
        # run an attach shows again while resuming goes to its run's stream.
        self._stream_sessions: dict[str, str] = {}
        # Between a drop and the attach that follows the socket opening again.
        self._resuming = False
        self._listeners: list[asyncio.Queue[Event]] = []
        self._followers: list[asyncio.Queue[Event | Interruption]] = []
        # The ids of the latest requests sent, answered or not: what a
        # request streams after its answer still carries its id.
        self._asked: collections.OrderedDict[str, None] = collections.OrderedDict()

    def new_id(self, prefix: str) -> str:
        """A request id no other client of the same igni sends: `run-1f2e3d4c-1`."""
        return f"{prefix}-{self._tag}-{next(self._ids)}"

    # ── Calls ──

    def expect(self, request_id: str, reply: str = "rpc_response") -> asyncio.Future[Event]:
        """The answer to `request_id`, once it arrives. `forget` it when done.

        `reply` is what the answer looks like: `rpc_response` for the
        methods igni answers with one, `message` for those it answers with
        a message of its own. A message that carries the request's id but
        is not the answer — one of the events a call streams — is passed
        over.
        """
        future: asyncio.Future[Event] = asyncio.get_running_loop().create_future()
        self._waiting[request_id] = future
        self._replies[request_id] = reply
        self._asked[request_id] = None
        self._asked.move_to_end(request_id)
        while len(self._asked) > self.ASKED_KEPT:
            self._asked.popitem(last=False)
        return future

    def asked(self, request_id: str) -> bool:
        """Whether this client sent a request by `request_id`, among its latest
        `ASKED_KEPT`.

        A call may stream after it is answered — an attach shows its
        approvals again, and ends them with a `stream_end` of its id — so
        a message carrying a request's id is that request's even once it
        is answered and forgotten.
        """
        return request_id in self._asked

    def forget(self, request_id: str) -> None:
        self._waiting.pop(request_id, None)
        self._replies.pop(request_id, None)

    # ── Streams and listeners ──

    def open_stream(
        self,
        request_id: str,
        queue: asyncio.Queue[StreamItem] | None = None,
        *,
        session_id: str = "",
    ) -> asyncio.Queue[StreamItem]:
        """Collect every message answering `request_id`. Open it before sending the request.

        Pass `queue` to collect several requests' messages in one place — a
        run and the approvals answered in it. `session_id`, the session the
        request is about, lets a paused run that an attach shows again after
        a drop reach this stream (`suspend`).
        """
        if queue is None:
            queue = asyncio.Queue()
        self._streams[request_id] = queue
        if session_id:
            self._stream_sessions[request_id] = session_id
        return queue

    def close_stream(self, request_id: str) -> None:
        self._streams.pop(request_id, None)
        self._stream_sessions.pop(request_id, None)

    def listen(self) -> asyncio.Queue[Event]:
        """A queue of every message igni sends, from now on."""
        queue: asyncio.Queue[Event] = asyncio.Queue()
        self._listeners.append(queue)
        return queue

    def unlisten(self, queue: asyncio.Queue[Event]) -> None:
        with contextlib.suppress(ValueError):
            self._listeners.remove(queue)

    def follow(self) -> asyncio.Queue[Event | Interruption]:
        """A queue of every message igni sends from now on, and of what interrupts it.

        A followed call (`igni_client.calls.Call`) reads it: an interruption
        ends what it follows, as it ends a run.
        """
        queue: asyncio.Queue[Event | Interruption] = asyncio.Queue()
        self._followers.append(queue)
        return queue

    def unfollow(self, queue: asyncio.Queue[Event | Interruption]) -> None:
        with contextlib.suppress(ValueError):
            self._followers.remove(queue)

    # ── Delivering ──

    def deliver(self, event: Event) -> None:
        """Hand `event` to every listener, and to the call or stream it answers."""
        for queue in self._listeners:
            queue.put_nowait(event)
        for follower in self._followers:
            follower.put_nowait(event)
        if not event.id:
            return
        waiter = self._waiting.get(event.id)
        if waiter is not None and event.type != "rpc_request" and self._is_answer(event.id, event):
            if not waiter.done():
                waiter.set_result(event)
            return
        stream = self._streams.get(event.id)
        if stream is not None:
            stream.put_nowait(event)
            return
        if self._resuming and event.type == "run_paused" and self.asked(event.id):
            self._reshown(event)

    def _reshown(self, event: Event) -> None:
        """A paused run this client's attach showed again while resuming: to the runs of its session."""
        queues = {
            id(queue): queue
            for request_id, queue in self._streams.items()
            if event.session_id and self._stream_sessions.get(request_id) == event.session_id
        }
        for queue in queues.values():
            queue.put_nowait(event)

    def _is_answer(self, request_id: str, event: Event) -> bool:
        """Whether `event` is the answer to `request_id`, and not one of its events.

        The events a call streams may carry the request's own id — the
        approvals an attach shows again do — so the id alone does not say
        which is which: what the answer looks like does.
        """
        if self._replies.get(request_id, "rpc_response") == "rpc_response":
            return event.type in ("rpc_response", "error")
        return event.type != "rpc_response"

    def interrupt(self, error: IgniClientError) -> None:
        """End every call and run in flight: they cannot be followed any more."""
        self._resuming = False
        for waiter in list(self._waiting.values()):
            if not waiter.done():
                waiter.set_exception(error)
        for stream in self._streams.values():
            stream.put_nowait(Interruption(error))
        for follower in self._followers:
            follower.put_nowait(Interruption(error))

    def suspend(self, error: IgniClientError) -> None:
        """The socket dropped and is being opened again: calls in flight end with `error`, runs wait.

        A call's answer may be lost with the socket, so it ends; so does a
        followed call (`igni_client.calls.Call`). A run goes on in igni and
        its stream stays open: it is told the socket dropped (`Suspension`)
        and, after `resume`, that it is open again (`Resumption`). Until
        then, a paused run this client's attach shows again goes to the runs
        of its session.
        """
        self._resuming = True
        for waiter in list(self._waiting.values()):
            if not waiter.done():
                waiter.set_exception(error)
        for follower in self._followers:
            follower.put_nowait(Interruption(error))
        for queue in self._stream_queues():
            queue.put_nowait(Suspension())

    def resume(self) -> None:
        """The socket is open again and its sessions are attached: the runs waiting go on."""
        self._resuming = False
        for queue in self._stream_queues():
            queue.put_nowait(Resumption())

    def _stream_queues(self) -> list[asyncio.Queue[StreamItem]]:
        """Each open stream's queue once, though several requests share it (a run and its answers)."""
        return list({id(queue): queue for queue in self._streams.values()}.values())
