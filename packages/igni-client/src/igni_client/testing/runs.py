"""Runs, played from a script: prompts, pauses for approval, resumes on the answer, cancels.

As igni does, an attach shows a session's waiting approvals again
(`reshow`), and each session's state is listed (`states`): running, waiting
on an approval, or idle.
"""

from __future__ import annotations

import asyncio

from pydantic import BaseModel

from igni_client.models import (
    Cancel,
    ErrorMessage,
    HitlDecision,
    HitlResponseBatch,
    InfoMessage,
    QueueMessage,
    Requirement,
    RequirementResolved,
    RunPaused,
    SessionState,
    SessionStates,
    StreamEnd,
    UserMessage,
    UserMessageReceived,
)
from igni_client.testing.server import FakeSocket
from igni_client.testing.steps import Delay, Pause, Script, Step, Steps


class Continuation(BaseModel):
    """What a paused run plays once its calls are answered."""

    session_id: str
    steps: list[Step]
    requirement: Requirement | None = None


class FakeRuns:
    """Plays a run for every prompt, broadcasting it on `socket`."""

    def __init__(self, socket: FakeSocket) -> None:
        self._socket = socket
        #: What a prompt runs. Return the steps of the run for the prompt's text.
        self.script: Script = Steps.echo
        #: Every approval answer, in order: the decisions of each batch.
        self.decisions: list[list[HitlDecision]] = []
        #: Refuse every answer that changes a call's arguments (`edit_refused`), as igni does
        #: when the edit does not fit the tool or the rules refuse it; the run keeps waiting.
        self.refuse_edits = False
        self._paused: dict[str, Continuation] = {}
        self._active: dict[str, str] = {}

    async def prompt(self, message: UserMessage) -> None:
        await self._socket.broadcast(
            UserMessageReceived(
                session_id=message.session_id, text=message.text, client_id=message.client_id
            )
        )
        self._active[message.session_id] = message.id
        await self._play(message.id, message.session_id, list(self.script(message.text)))

    async def queue(self, message: QueueMessage) -> None:
        await self._socket.broadcast(
            UserMessageReceived(session_id=message.session_id, text=message.text, queued=True)
        )

    def running(self, session_id: str) -> bool:
        """Whether a turn is running in `session_id`."""
        return bool(self._active.get(session_id))

    def waiting(self, session_id: str) -> list[Requirement]:
        """The tool calls `session_id` waits on an approval for, in the order asked."""
        return [
            c.requirement
            for c in self._paused.values()
            if c.session_id == session_id and c.requirement is not None
        ]

    def states(self) -> SessionStates:
        """Every session doing something, as `list_session_states` answers: waiting, or running."""
        sessions = []
        for session_id in dict.fromkeys(
            [*self._active, *(c.session_id for c in self._paused.values())]
        ):
            waiting = self.waiting(session_id)
            if waiting:
                sessions.append(
                    SessionState(
                        session_id=session_id, state="waiting", waiting_approvals=len(waiting)
                    )
                )
            elif self.running(session_id):
                sessions.append(SessionState(session_id=session_id, state="running"))
        return SessionStates(sessions=sessions)

    async def reshow(self, session_id: str, request_id: str) -> None:
        """What an attach of `session_id` streams after its answer: the approvals it waits on, again."""
        waiting = self.waiting(session_id)
        if not waiting:
            return
        await self._socket.broadcast(
            RunPaused(
                id=request_id, session_id=session_id, run_id=Steps.RUN_ID, requirements=waiting
            )
        )
        await self._socket.broadcast(StreamEnd(id=request_id, session_id=session_id))

    async def cancel(self, cancel: Cancel) -> None:
        active = self._active.pop(cancel.session_id, "")
        if not active:
            return
        # A turn paused on an approval ends too, and its approvals go: every
        # client is told, and an answer afterwards continues nothing, as igni
        # plays it.
        for requirement_id, waiting in list(self._paused.items()):
            if waiting.session_id == cancel.session_id:
                del self._paused[requirement_id]
                await self._socket.broadcast(
                    RequirementResolved(session_id=cancel.session_id, requirement_id=requirement_id)
                )
        await self._socket.broadcast(
            InfoMessage(id=active, session_id=cancel.session_id, text="Run cancelled by user.")
        )
        await self._socket.broadcast(StreamEnd(id=active, session_id=cancel.session_id))

    async def resume(self, batch: HitlResponseBatch) -> None:
        self.decisions.append(list(batch.decisions))
        refused = self._refused_edit(batch)
        if refused:
            # As igni refuses an edit: nothing in the message is answered, every call keeps waiting.
            await self._socket.broadcast(
                ErrorMessage(
                    id=batch.id, session_id=batch.session_id, text=refused, code="edit_refused"
                )
            )
            await self._socket.broadcast(StreamEnd(id=batch.id, session_id=batch.session_id))
            return
        continuation: Continuation | None = None
        gone: list[str] = []
        for decision in batch.decisions:
            waiting = self._paused.get(decision.requirement_id)
            edited = decision.edited_args is not None and waiting is not None
            await self._socket.broadcast(
                RequirementResolved(
                    session_id=batch.session_id,
                    requirement_id=decision.requirement_id,
                    edited=edited,
                    original_args=(
                        waiting.requirement.tool_args
                        if edited and waiting is not None and waiting.requirement is not None
                        else None
                    ),
                    edited_args=decision.edited_args if edited else None,
                )
            )
            waiting = self._paused.pop(decision.requirement_id, None)
            if waiting is None:
                gone.append(decision.requirement_id)
            continuation = waiting or continuation
        for requirement_id in gone:
            # As igni refuses an answer to an approval no longer waiting.
            await self._socket.broadcast(
                ErrorMessage(
                    id=batch.id,
                    session_id=batch.session_id,
                    text=f"Unknown requirement: {requirement_id}",
                    code="unknown_requirement",
                )
            )
        steps: list[Step] = []
        if continuation is not None:
            rejected = any(d.action == "reject" for d in batch.decisions)
            steps = Steps.rejected() if rejected else list(continuation.steps)
        self._active[batch.session_id] = batch.id
        await self._play(batch.id, batch.session_id, steps)

    def _refused_edit(self, batch: HitlResponseBatch) -> str:
        """Why igni would refuse this answer's edited arguments, or "" when it would take them."""
        for decision in batch.decisions:
            if decision.edited_args is None:
                continue
            waiting = self._paused.get(decision.requirement_id)
            if waiting is not None and (
                waiting.requirement is None or not waiting.requirement.editable
            ):
                return f"{decision.requirement_id}: this call cannot be edited"
            if self.refuse_edits:
                return f"{decision.requirement_id}: the edited arguments do not fit the tool"
        return ""

    async def _play(self, request_id: str, session_id: str, steps: list[Step]) -> None:
        for index, step in enumerate(steps):
            if isinstance(step, Delay):
                await asyncio.sleep(step.seconds)
            elif isinstance(step, Pause):
                await self._pause(request_id, session_id, step, steps[index + 1 :])
                return
            else:
                await self._socket.broadcast(
                    step.model_copy(update={"id": request_id, "session_id": session_id})
                )
        await self._socket.broadcast(StreamEnd(id=request_id, session_id=session_id))
        if self._active.get(session_id) == request_id:
            self._active.pop(session_id, None)

    async def _pause(
        self, request_id: str, session_id: str, pause: Pause, rest: list[Step]
    ) -> None:
        for requirement in pause.requirements:
            self._paused[requirement.requirement_id] = Continuation(
                session_id=session_id, steps=rest, requirement=requirement
            )
        await self._socket.broadcast(
            RunPaused(
                id=request_id,
                session_id=session_id,
                run_id=Steps.RUN_ID,
                requirements=pause.requirements,
            )
        )
        await self._socket.broadcast(StreamEnd(id=request_id, session_id=session_id))


__all__ = ["Continuation", "FakeRuns"]
