"""Workflow runs as igni keeps them: each event numbered, kept, and pushed to every client.

A test starts a run (`start()`, also from its own `run_workflow` answer), says what it
does (`emit()`, `finish()`, `fail()`, `interrupt()`), and every client
attached receives each event as a `workflow_event` push — those attached
later read what came before through `get_workflow_run`,
`list_workflow_runs` and `list_workflow_events`, as from igni.
"""

from __future__ import annotations

import itertools
import time
from typing import Any, cast

from pydantic import JsonValue

from igni_client.models import (
    RpcRequest,
    WorkflowAgentCall,
    WorkflowEventRecord,
    WorkflowEventsPage,
    WorkflowEventsRequest,
    WorkflowLogLine,
    WorkflowPhaseProgress,
    WorkflowRunDetail,
    WorkflowRunGetRequest,
    WorkflowRunListRequest,
    WorkflowRunSummary,
)
from igni_client.testing.methods import DEFAULT_SESSION, FakeMethods
from igni_client.testing.server import FakeSocket
from igni_client.wire import Event

_LAST = ("workflow_completed", "workflow_failed")
#: The most events igni returns in one `list_workflow_events`.
EVENTS_PER_PAGE = 1000


def _text(payload: dict[str, Any], key: str) -> str:
    value = payload.get(key)
    return value if isinstance(value, str) else ""


def _maybe_text(payload: dict[str, Any], key: str) -> str | None:
    value = payload.get(key)
    return value if isinstance(value, str) else None


def _number(payload: dict[str, Any], key: str) -> int | None:
    value = payload.get(key)
    return int(value) if isinstance(value, int | float) and not isinstance(value, bool) else None


class FakeWorkflowRun:
    """One run: its records in order, and whether its process still goes."""

    def __init__(self, run_id: str, name: str, session_id: str, args: dict[str, JsonValue]) -> None:
        self.run_id = run_id
        self.name = name
        self.session_id = session_id
        self.args = args
        self.records: list[WorkflowEventRecord] = []
        #: Whether its process still goes: `False` once it ended or igni lost it.
        self.live = True
        self.cancelling = False
        self.started_at = int(time.time() * 1000)

    @property
    def last_seq(self) -> int:
        return self.records[-1].run_seq if self.records else 0

    def state(self) -> str:
        last = self.records[-1] if self.records else None
        if last is not None and last.type in _LAST:
            if last.type == "workflow_failed":
                return "failed"
            return "cancelled" if last.payload.get("status") == "cancelled" else "completed"
        if self.live:
            return "cancelling" if self.cancelling else "running"
        return "interrupted"

    def detail(self) -> WorkflowRunDetail:
        """The run folded as igni folds it."""
        phases: dict[str, WorkflowPhaseProgress] = {}
        calls: dict[str, WorkflowAgentCall] = {}
        logs: list[WorkflowLogLine] = []
        started = self.records[0].ts if self.records else self.started_at
        ended_at: int | None = None
        result: JsonValue = None
        error = ""
        duration: int | None = None
        for record in self.records:
            payload = cast(dict[str, Any], record.payload)
            match record.type:
                case "phase_started":
                    phase_id = _text(payload, "phase_id")
                    phases[phase_id] = WorkflowPhaseProgress(
                        phase_id=phase_id,
                        title=_text(payload, "title"),
                        state="running",
                        started_at=record.ts,
                    )
                case "phase_completed" if _text(payload, "phase_id") in phases:
                    phase = phases[_text(payload, "phase_id")]
                    phase.state = _text(payload, "status") or "completed"  # type: ignore[assignment]
                    phase.ended_at = record.ts
                    phase.duration_ms = _number(payload, "duration_ms")
                case "agent_started":
                    call_id = _text(payload, "id")
                    calls[call_id] = WorkflowAgentCall(
                        id=call_id,
                        label=_text(payload, "label") or "agent",
                        agent=_maybe_text(payload, "agent"),
                        phase_id=_maybe_text(payload, "phase_id"),
                        state="running",
                        started_at=record.ts,
                        prompt_preview=_text(payload, "prompt_preview"),
                    )
                case "agent_completed" if _text(payload, "id") in calls:
                    call = calls[_text(payload, "id")]
                    call.state = _text(payload, "status") or "failed"  # type: ignore[assignment]
                    call.ended_at = record.ts
                    call.duration_ms = _number(payload, "duration_ms")
                    call.result = _text(payload, "result")
                    call.result_truncated = payload.get("result_truncated") is True
                    call.error = _text(payload, "error")
                case "log":
                    logs.append(
                        WorkflowLogLine(
                            ts=record.ts,
                            text=_text(payload, "text"),
                            phase_id=_maybe_text(payload, "phase_id"),
                        )
                    )
                case "workflow_completed" | "workflow_failed":
                    ended_at = record.ts
                    result = payload.get("result")
                    error = _text(payload, "error")
                    duration = _number(payload, "duration_ms")
        state = self.state()
        going = [p.title for p in phases.values() if p.state == "running"]
        return WorkflowRunDetail(
            workflow_run_id=self.run_id,
            name=self.name,
            state=state,  # type: ignore[arg-type]
            started_at=started,
            ended_at=ended_at,
            current_phase=going[-1] if going and state in ("running", "cancelling") else None,
            last_seq=self.last_seq,
            args=self.args,
            phases=list(phases.values()),
            agent_calls=list(calls.values()),
            logs=logs,
            result=result,
            error=error,
            duration_ms=duration,
        )

    def summary(self) -> WorkflowRunSummary:
        detail = self.detail()
        return WorkflowRunSummary(
            workflow_run_id=detail.workflow_run_id,
            name=detail.name,
            state=detail.state,
            started_at=detail.started_at,
            ended_at=detail.ended_at,
            current_phase=detail.current_phase,
            last_seq=detail.last_seq,
        )


class FakeWorkflows:
    """The workflow runs igni keeps, and the calls that read them."""

    METHODS = (
        "get_workflow_run",
        "list_workflow_runs",
        "list_workflow_events",
    )

    def __init__(self, socket: FakeSocket) -> None:
        self._socket = socket
        self._ids = itertools.count(1)
        #: Every run, by id, in the order started.
        self.runs: dict[str, FakeWorkflowRun] = {}

    def start(
        self,
        name: str = "nightly",
        *,
        session_id: str = DEFAULT_SESSION,
        args: dict[str, JsonValue] | None = None,
        run_id: str = "",
    ) -> str:
        """A run that has started and said nothing yet; returns its id."""
        run_id = run_id or f"wf_{next(self._ids)}"
        self.runs[run_id] = FakeWorkflowRun(run_id, name, session_id, dict(args or {}))
        return run_id

    async def emit(
        self,
        run_id: str,
        type_: str,
        payload: dict[str, JsonValue] | None = None,
        *,
        push: bool = True,
    ) -> WorkflowEventRecord:
        """The run records an event: numbered, kept, and pushed to every client attached.

        `push=False` keeps it without the push reaching anyone, as a frame lost on the way.
        """
        run = self.runs[run_id]
        record = WorkflowEventRecord(
            workflow_run_id=run_id,
            name=run.name,
            ts=int(time.time() * 1000),
            seq=len(run.records),
            run_seq=run.last_seq + 1,
            type=type_,
            payload=dict(payload or {}),
        )
        run.records.append(record)
        if type_ in _LAST:
            run.live = False
        if not push:
            return record
        await self._socket.push(
            "workflow_event", record.model_dump(mode="json"), session_id=run.session_id
        )
        return record

    async def finish(self, run_id: str, result: JsonValue = None) -> WorkflowEventRecord:
        """The run ends, returning `result`."""
        return await self.emit(
            run_id, "workflow_completed", {"status": "completed", "result": result}
        )

    async def fail(self, run_id: str, error: str) -> WorkflowEventRecord:
        """The run fails with `error`."""
        return await self.emit(run_id, "workflow_failed", {"error": error})

    def interrupt(self, run_id: str) -> None:
        """igni stops before the run reported an end: it reads as `interrupted` from now on."""
        self.runs[run_id].live = False

    def plays(self, method: str) -> bool:
        return method in self.METHODS

    async def answer(self, call: RpcRequest) -> Event:
        """igni's answer to one of the workflow calls."""
        args = dict(call.args)
        session_id = call.session_id or DEFAULT_SESSION
        match call.method:
            case "get_workflow_run":
                asked = WorkflowRunGetRequest.model_validate(args)
                run = self._of(session_id, asked.workflow_run_id)
                if run is None:
                    return self._not_found(call, asked.workflow_run_id)
                return FakeMethods.reply(call, run.detail())
            case "list_workflow_runs":
                WorkflowRunListRequest.model_validate(args)
                mine = [r for r in self.runs.values() if r.session_id == session_id]
                return FakeMethods.reply(call, [r.summary() for r in reversed(mine)])
            case _:
                read = WorkflowEventsRequest.model_validate(args)
                run = self._of(session_id, read.workflow_run_id)
                if run is None:
                    return self._not_found(call, read.workflow_run_id)
                later = [r for r in run.records if r.run_seq > read.since]
                page = later[:EVENTS_PER_PAGE]
                return FakeMethods.reply(
                    call,
                    WorkflowEventsPage(
                        workflow_run_id=run.run_id,
                        events=page,
                        state=run.state(),  # type: ignore[arg-type]
                        last_seq=run.last_seq,
                        more=len(later) > len(page),
                    ),
                )

    def _of(self, session_id: str, run_id: str) -> FakeWorkflowRun | None:
        run = self.runs.get(run_id)
        return run if run is not None and run.session_id == session_id else None

    @staticmethod
    def _not_found(call: RpcRequest, run_id: str) -> Event:
        return FakeMethods.not_found(call, f"this session has no workflow run {run_id!r}")


__all__ = ["FakeWorkflowRun", "FakeWorkflows"]
