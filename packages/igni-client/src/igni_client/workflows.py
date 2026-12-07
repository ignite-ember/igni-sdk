"""A session's workflows: igni's methods, and `follow()`, which reads a run from any point.

`session.workflows` is igni's own `run`, `cancel`, `list`, `get`, `runs`
and `events` (`igni_client.api.SessionWorkflows`), and `follow()`: every
event of one run from a point on, once each and in order, across the
socket dropping and opening again. It reads what igni kept
(`list_workflow_events`), then the run's `workflow_event` pushes, and
reads again whenever the pushes skip a number — so a client that attached
an hour into a run sees its first event as well as its next.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from typing import Any, cast

from igni_client.api import SessionWorkflows
from igni_client.calls import Caller
from igni_client.connection import Connection
from igni_client.errors import RunInterrupted
from igni_client.models import PushNotification, WorkflowEventRecord
from igni_client.routing import Interruption, Resumption, StreamItem, Suspension

#: A run's state once it records nothing more.
ENDED_STATES = frozenset({"completed", "failed", "cancelled", "interrupted"})
#: The event types a run's last event has.
LAST_EVENTS = frozenset({"workflow_completed", "workflow_failed"})


class _Place:
    """How far a follow has read: the last `run_seq` yielded, and whether the run is over."""

    def __init__(self, since: int) -> None:
        self.seq = since
        self.ended = False


class Workflows(SessionWorkflows):
    """Workflows: scripted runs this session starts and follows."""

    def __init__(self, caller: Caller, conn: Connection) -> None:
        super().__init__(caller)
        self._conn = conn

    async def follow(
        self, workflow_run_id: str, *, since: int = 0
    ) -> AsyncIterator[WorkflowEventRecord]:
        """Every event of a run after `since`, in order, each once; ends with the run's last.

        `since` is the `run_seq` of the last event already seen: 0 (the
        default) reads the run from its start, a report's `last_seq`
        (`get()`) from where the report stopped. What igni kept comes
        first, then the run's pushes as they arrive. When the socket drops
        and opens again, what was missed meanwhile is read back, so nothing
        is skipped and nothing repeats; when igni moves (a VM woken
        elsewhere), the new igni is read from where the follow stood, and a
        run that did not survive the move ends as `interrupted`. Ends after `workflow_completed` or
        `workflow_failed`, or once igni says the run is over without one
        (`interrupted`: igni stopped before the run reported an end). An
        unknown run raises `MethodFailed`; a client closed, or a socket that
        will not open again, raises as a run's `send()` does.
        """
        router = self._conn.router
        stream_id = router.new_id("workflow-follow")
        # One queue: igni's messages as a listener, the socket's drops as a stream.
        queue = router.listen()
        items = cast("asyncio.Queue[StreamItem]", queue)
        router.open_stream(stream_id, items)
        place = _Place(since)
        try:
            async for kept in self._read_back(workflow_run_id, place, items):
                yield kept
            while not place.ended:
                item = await items.get()
                if isinstance(item, Interruption) and not isinstance(item.error, RunInterrupted):
                    raise item.error
                if isinstance(item, Interruption):
                    # igni moved (a VM woken elsewhere): the new igni has the session's log.
                    async for kept in self._read_back(workflow_run_id, place, items):
                        yield kept
                    continue
                if isinstance(item, Suspension):
                    continue
                if isinstance(item, Resumption):
                    async for missed in self._read_back(workflow_run_id, place, items):
                        yield missed
                    continue
                pushed = self._record_of(item, workflow_run_id)
                if pushed is None or pushed.run_seq <= place.seq:
                    continue
                if pushed.run_seq != place.seq + 1:
                    async for missed in self._read_back(workflow_run_id, place, items):
                        yield missed
                    continue
                place.seq = pushed.run_seq
                place.ended = pushed.type in LAST_EVENTS
                yield pushed
        finally:
            router.close_stream(stream_id)
            router.unlisten(queue)

    async def _read_back(
        self, workflow_run_id: str, place: _Place, items: asyncio.Queue[StreamItem]
    ) -> AsyncIterator[WorkflowEventRecord]:
        """What igni kept after `place`, page by page; waits out a drop and reads again."""
        while True:
            try:
                page = await self.events(workflow_run_id, since=place.seq)
            except RunInterrupted:
                await self._reopened(items)
                continue
            for record in page.events:
                if record.run_seq <= place.seq:
                    continue
                place.seq = record.run_seq
                place.ended = record.type in LAST_EVENTS
                yield record
            if page.more and page.events:
                continue
            if page.state in ENDED_STATES and place.seq >= page.last_seq:
                place.ended = True
            return

    @staticmethod
    async def _reopened(items: asyncio.Queue[StreamItem]) -> None:
        """Wait for the socket to open again; raise if it will not."""
        while True:
            item = await items.get()
            if isinstance(item, Interruption) and not isinstance(item.error, RunInterrupted):
                raise item.error
            if isinstance(item, Interruption | Resumption):
                return

    @staticmethod
    def _record_of(item: Any, workflow_run_id: str) -> WorkflowEventRecord | None:
        """The run's record a push carries, or `None` for anything else."""
        if not isinstance(item, PushNotification) or item.channel != "workflow_event":
            return None
        payload = item.payload
        if isinstance(payload, WorkflowEventRecord):
            record = payload
        elif isinstance(payload, dict):
            record = WorkflowEventRecord.model_validate(payload)
        else:
            return None
        return record if record.workflow_run_id == workflow_run_id else None


__all__ = ["ENDED_STATES", "LAST_EVENTS", "Workflows"]
