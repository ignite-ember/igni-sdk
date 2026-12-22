"""Approvals: a paused run's tool calls, and the answers that resume it.

When the agent wants to use a tool that needs a person's yes, igni pauses
the run and the stream yields an `ApprovalRequested`. Answer it in the
loop — `approve()`, `reject()` or `decide()` — and the same loop carries
on with the resumed run:

    async for event in session.send("Clean up the build directory"):
        if isinstance(event, ApprovalRequested):
            await event.approve()

igni asks about every tool call of a pause together and reads one answer
for all of them, so each answer covers every call: `decide()` raises
`ValueError` for a call left out.

A loop that ends without answering leaves the run waiting on igni's side;
it is offered again the next time the session is opened.

An approval can stop waiting before it is answered: the run was cancelled,
or another client answered it first. The loop then yields an
`ApprovalWithdrawn` — whether igni said so before the answer went (nothing
is sent) or refused the answer — and carries on with whatever is still
going; answering such an approval never ends the loop with an error.

A call whose `editable` is true can be allowed with changed arguments:
`Decision.allow_edited({...})`. igni checks them against the tool's argument
schema and the permission rules; if it refuses, the loop yields an
`EditRefused` and the same approval waits for another answer.
"""

from __future__ import annotations

import inspect
from collections.abc import Awaitable, Callable, Mapping
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

from igni_client.errors import ApprovalRequired
from igni_client.models import HitlDecision, Requirement, RunPaused

#: How far an allowed call's answer reaches: this call (`once`), every
#: identical call (`always`), or similar calls (`similar`). Only igni's window
#: saves a rule; an approver answers `once`.
Choice = Literal["once", "always", "similar"]
#: How far any answer reaches: an allowed call's `Choice`, or — for a
#: refusal — `deny`, refusing such calls from now on.
Scope = Literal["once", "always", "similar", "deny"]


class Decision(BaseModel):
    """The answer to one tool call waiting for approval."""

    model_config = ConfigDict(frozen=True)

    action: Literal["confirm", "reject"]
    choice: Scope = "once"
    #: The arguments to run the call with instead of the model's (an editable call, allowed once).
    edited_args: dict[str, Any] | None = None

    @classmethod
    def allow(cls, choice: Choice = "once") -> Decision:
        """Let the call run. `always` and `similar` save a permission rule for next time."""
        return cls(action="confirm", choice=choice)

    @classmethod
    def allow_edited(cls, edited_args: Mapping[str, Any]) -> Decision:
        """Let the call run once, with `edited_args` instead of the model's arguments."""
        return cls(action="confirm", choice="once", edited_args=dict(edited_args))

    @classmethod
    def deny(cls, *, remember: bool = False) -> Decision:
        """Refuse the call. `remember=True` saves a rule refusing it from now on."""
        return cls(action="reject", choice="deny" if remember else "once")

    def frame(self, requirement_id: str) -> HitlDecision:
        """This answer as igni reads it, for the call `requirement_id`."""
        if self.edited_args is None:
            return HitlDecision(
                requirement_id=requirement_id, action=self.action, choice=self.choice
            )
        return HitlDecision(
            requirement_id=requirement_id,
            action=self.action,
            choice=self.choice,
            edited_args=self.edited_args,
        )


Answer = bool | Decision
Policy = bool | Callable[[Requirement], Answer | Awaitable[Answer]]


class ApprovalRequested:
    """The run paused: these tool calls wait for a yes or a no."""

    def __init__(
        self, paused: RunPaused, answer: Callable[[list[HitlDecision]], Awaitable[None]]
    ) -> None:
        self.paused = paused
        self._answer = answer
        self.answered = False
        self._sending = False

    @property
    def run_id(self) -> str:
        return self.paused.run_id

    @property
    def requirements(self) -> list[Requirement]:
        return self.paused.requirements

    async def approve(self, choice: Choice = "once") -> None:
        """Let every call run."""
        await self.decide({r.requirement_id: Decision.allow(choice) for r in self.requirements})

    async def reject(self, *, remember: bool = False) -> None:
        """Refuse every call."""
        await self.decide(
            {r.requirement_id: Decision.deny(remember=remember) for r in self.requirements}
        )

    async def decide(self, decisions: Mapping[str, Decision]) -> None:
        """Answer each call by its `requirement_id`. Every one must be answered."""
        if self.answered or self._sending:
            raise RuntimeError("this approval was already answered")
        missing = [r.requirement_id for r in self.requirements if r.requirement_id not in decisions]
        if missing:
            raise ValueError(f"every call needs an answer; missing {missing}")
        for r in self.requirements:
            decision = decisions[r.requirement_id]
            if decision.edited_args is None:
                continue
            if not r.editable:
                raise ValueError(f"the call {r.requirement_id} cannot be edited")
            if decision.action != "confirm" or decision.choice != "once":
                raise ValueError("edited arguments go with allowing the call once")
        frames = [decisions[r.requirement_id].frame(r.requirement_id) for r in self.requirements]
        self._sending = True
        try:
            await self._answer(frames)
        finally:
            self._sending = False
        self.answered = True

    def __repr__(self) -> str:
        names = ", ".join(r.friendly_name or r.tool_name for r in self.requirements)
        return f"ApprovalRequested({names})"


class ApprovalWithdrawn:
    """An approval this run offered stopped waiting before its answer counted.

    Its run was cancelled, or another client answered it first: igni said so
    (`requirement_resolved`) before the answer went, and nothing was sent,
    or it refused the answer as naming an approval no longer waiting (an
    `error` with the `unknown_requirement` code). Nothing ran on this
    answer. The loop carries on with what is still going — after a
    `cancel()` and a new prompt, the new run.
    """

    #: Not a wire message: the run's own word, so a loop can match on `type` as on igni's.
    type = "approval_withdrawn"

    def __init__(self, requirement_ids: list[str], reason: str) -> None:
        #: The calls whose approval stopped waiting.
        self.requirement_ids = requirement_ids
        #: What igni said, or why nothing was sent.
        self.reason = reason

    def __repr__(self) -> str:
        return f"ApprovalWithdrawn({self.requirement_ids!r})"


class EditRefused:
    """igni refused an answer's edited arguments: nothing was answered, and the approval waits again.

    `reason` says which call and why (the arguments did not fit the tool's
    schema, or the permission rules refuse the edited call). Answer
    `approval` again — with other arguments, as the model asked, or a no.
    """

    #: Not a wire message: the run's own word, so a loop can match on `type` as on igni's.
    type = "edit_refused"

    def __init__(self, approval: ApprovalRequested, reason: str) -> None:
        #: The same approval, open for another answer.
        self.approval = approval
        #: What igni said.
        self.reason = reason

    def __repr__(self) -> str:
        return f"EditRefused({self.reason!r})"


class Approver:
    """Answers every approval a run asks for with one `Policy`, as `ask(approve=...)` does."""

    def __init__(self, policy: Policy | None) -> None:
        self._policy = policy

    async def answer(self, request: ApprovalRequested) -> None:
        """Decide each call of `request`; with no policy, the pause is an error."""
        if self._policy is None:
            raise ApprovalRequired(request.requirements)
        await request.decide(
            {r.requirement_id: await self._decision(self._policy, r) for r in request.requirements}
        )

    @staticmethod
    async def _decision(policy: Policy, requirement: Requirement) -> Decision:
        if isinstance(policy, bool):
            answer: Answer = policy
        else:
            result = policy(requirement)
            answer = await result if inspect.isawaitable(result) else result
        if isinstance(answer, Decision):
            return answer
        return Decision.allow() if answer else Decision.deny()
