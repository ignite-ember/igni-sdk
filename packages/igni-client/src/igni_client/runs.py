"""A run: one prompt, followed from the first token to the end, approvals included.

A run is a stream of `Event`s, across every stream it opens: the prompt's,
and one for each answered approval (see `igni_client.approvals`).

A run outlives a dropped socket. When Fleet's socket drops and is opened
again, the run goes on in igni, and so does its stream: once the client has
attached its sessions again it asks after the run. Still going, or waiting
on an approval, the run is followed on — an approval igni asked for while
the socket was down is offered then, as the attach shows it again. Over
while the socket was down, the stream ends with `RunInterrupted`: its end
was lost. igni keeps nothing for a client that was away, so what it
streamed in that gap is not seen, and nothing is seen twice.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable

from igni_client import access
from igni_client.approvals import ApprovalRequested
from igni_client.connection import Connection
from igni_client.errors import IgniClientError, NotAllowed, RunInterrupted
from igni_client.models import (
    ErrorMessage,
    HitlDecision,
    HitlResponseBatch,
    RequirementDetails,
    RunPaused,
    SessionStates,
    StreamEnd,
    UserMessage,
)
from igni_client.routing import Interruption, Resumption, StreamItem, Suspension
from igni_client.wire import Event

#: A session's states in which a run is still going in it.
STILL_GOING = frozenset({"running", "waiting"})


class Run:
    """Follows one run across the streams it opens: the prompt's, and each approval's."""

    def __init__(self, conn: Connection, session_id: str) -> None:
        self._conn = conn
        self._session_id = session_id
        self._queue: asyncio.Queue[StreamItem] = asyncio.Queue()
        self._open: set[str] = set()
        # The streams opened by answering an approval.
        self._answers: set[str] = set()
        self._pending: ApprovalRequested | None = None
        # Every tool call offered for approval: an attach showing one again is no new pause.
        self._offered: set[str] = set()
        # A resume found the session idle: a stream still open once the queue is read lost its end.
        self._end_lost = False

    async def stream(self, frame: UserMessage) -> AsyncIterator[Event | ApprovalRequested]:
        """Send `frame` (a `user_message`) and yield the run until it ends or waits unanswered."""
        try:
            await self._start(frame)
            while self._open:
                if self._end_lost and self._queue.empty():
                    raise RunInterrupted(
                        f"the connection to {self._conn.target.describe()} dropped and the run "
                        "ended while it was down; it may have finished"
                    )
                item = await self._queue.get()
                if isinstance(item, Interruption):
                    raise item.error
                if isinstance(item, Suspension):
                    continue
                if isinstance(item, Resumption):
                    self._end_lost = not await self._still_going()
                    continue
                if isinstance(item, ErrorMessage) and item.id in self._answers:
                    # igni refused the answer: this program may not approve.
                    raise NotAllowed(item.text or "igni refused the approval")
                if isinstance(item, StreamEnd):
                    self._open.discard(item.id)
                    self._conn.router.close_stream(item.id)
                    continue
                if isinstance(item, RunPaused):
                    async for offered in self._paused(item):
                        yield offered
                    continue
                if isinstance(item, RequirementDetails) and self._pending is not None:
                    for requirement in self._pending.requirements:
                        if requirement.requirement_id == item.requirement_id:
                            requirement.details = item.details
                            requirement.details_pending = False
                yield item
        finally:
            for request_id in self._open:
                self._conn.router.close_stream(request_id)
            self._open.clear()

    async def _paused(self, paused: RunPaused) -> AsyncIterator[ApprovalRequested]:
        """Offer a pause — once: an attach showing it again after a drop offers nothing new.

        A pause an attach showed again carries the attach's id, not one of
        this run's streams: igni is waiting, so every stream this run had
        open ended while the socket was down. They go once it is offered.
        """
        ids = {requirement.requirement_id for requirement in paused.requirements}
        if ids and ids <= self._offered:
            return
        self._offered |= ids
        cut = set() if paused.id in self._open else set(self._open)
        self._end_lost = False
        self._pending = ApprovalRequested(paused, self._answer)
        yield self._pending
        for request_id in cut:
            self._open.discard(request_id)
            self._conn.router.close_stream(request_id)

    async def _still_going(self) -> bool:
        """After a drop: whether the run is still going in igni (running, or waiting on an approval)."""
        try:
            reply = await self._conn.ask("list_session_states")
            states = SessionStates.model_validate(getattr(reply, "result", None))
        except RunInterrupted:
            # The socket dropped again under the question: the next resume asks again.
            return True
        except (IgniClientError, ValueError) as exc:
            raise RunInterrupted(
                f"the connection to {self._conn.target.describe()} dropped and the run could "
                f"not be found again ({exc}); it may have finished"
            ) from exc
        return any(
            s.session_id == self._session_id and s.state in STILL_GOING for s in states.sessions
        )

    async def _start(self, frame: UserMessage | HitlResponseBatch) -> None:
        self._conn.router.open_stream(frame.id, self._queue, session_id=self._session_id)
        self._open.add(frame.id)
        await self._conn.send(frame)

    async def _answer(self, decisions: list[HitlDecision]) -> None:
        access.check_answer(self._conn.target.standing, (d.choice for d in decisions))
        request_id = self._conn.router.new_id("hitl")
        self._answers.add(request_id)
        await self._start(
            HitlResponseBatch(id=request_id, session_id=self._session_id, decisions=decisions)
        )


def answer_elsewhere(
    conn: Connection, session_id: str
) -> Callable[[list[HitlDecision]], Awaitable[None]]:
    """How to answer a pause seen outside a run of this client's (`Session.events()`).

    The answer is sent; the resumed run is broadcast like any other, so
    whoever watches the session sees it go on.
    """

    async def answer(decisions: list[HitlDecision]) -> None:
        access.check_answer(conn.target.standing, (d.choice for d in decisions))
        await conn.send(
            HitlResponseBatch(
                id=conn.router.new_id("hitl"), session_id=session_id, decisions=decisions
            )
        )

    return answer
