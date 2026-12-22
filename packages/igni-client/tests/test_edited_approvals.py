"""A call igni marks `editable` can be allowed once with the person's own arguments.

igni checks the edit; if it refuses, nothing is answered, the loop yields an
`EditRefused` and the same approval waits for another answer.
"""

from __future__ import annotations

import asyncio

import pytest

from igni_client import ApprovalRequested, Decision, EditRefused, IgniClient, NotAllowed
from igni_client.models import ContentDelta, HitlResponseBatch, RequirementResolved
from igni_client.testing import FakeIgni, Steps


def _sent_decisions(fake: FakeIgni) -> list[list[dict[str, object]]]:
    keys = ("requirement_id", "action", "choice", "edited_args")
    return [
        [
            {k: v for k, v in d.model_dump().items() if k in keys and v is not None}
            for d in r.frame.decisions
        ]
        for r in fake.socket.received
        if isinstance(r.frame, HitlResponseBatch)
    ]


def test_an_edited_decision_carries_its_arguments_and_allows_once() -> None:
    decision = Decision.allow_edited({"path": "b.txt"})
    assert (decision.action, decision.choice) == ("confirm", "once")
    frame = decision.frame("q1")
    assert frame.edited_args == {"path": "b.txt"}
    assert Decision.allow().frame("q1").edited_args is None


async def test_the_run_goes_on_with_the_edited_arguments() -> None:
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        fake.runs.script = lambda text: [
            Steps.editable_approval("write_file", requirement_id="q1", path="a.txt"),
            *Steps.answer("written"),
        ]
        session = await igni.sessions.create()
        async for event in session.send("write"):
            if isinstance(event, ApprovalRequested):
                assert event.requirements[0].editable is True
                await event.decide({"q1": Decision.allow_edited({"path": "b.txt"})})
    assert _sent_decisions(fake) == [
        [
            {
                "requirement_id": "q1",
                "action": "confirm",
                "choice": "once",
                "edited_args": {"path": "b.txt"},
            }
        ]
    ]


async def test_a_refused_edit_leaves_the_approval_waiting_for_another_answer() -> None:
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        fake.runs.refuse_edits = True
        fake.runs.script = lambda text: [
            Steps.editable_approval("write_file", requirement_id="q1", path="a.txt"),
            *Steps.answer("written as asked"),
        ]
        session = await igni.sessions.create()
        refused: list[EditRefused] = []
        texts: list[str] = []
        async for event in session.send("write"):
            if isinstance(event, ApprovalRequested):
                await event.decide({"q1": Decision.allow_edited({"path": "/etc/passwd"})})
            elif isinstance(event, EditRefused):
                refused.append(event)
                assert event.approval.answered is False
                await event.approval.approve()
            elif isinstance(event, ContentDelta):
                texts.append(event.text)
    assert len(refused) == 1
    assert "do not fit the tool" in refused[0].reason
    assert "written as asked" in "".join(texts)
    sent = _sent_decisions(fake)
    assert len(sent) == 2
    assert "edited_args" not in sent[1][0]


async def test_a_call_that_is_not_editable_cannot_be_sent_with_changes() -> None:
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        fake.runs.script = lambda text: [
            Steps.approval("deploy", requirement_id="q1"),
            *Steps.answer("ok"),
        ]
        session = await igni.sessions.create()
        async for event in session.send("deploy"):
            if isinstance(event, ApprovalRequested):
                with pytest.raises(ValueError, match="cannot be edited"):
                    await event.decide({"q1": Decision.allow_edited({"x": 1})})
                await event.reject()
    assert all("edited_args" not in d for batch in _sent_decisions(fake) for d in batch)


async def test_changed_arguments_go_only_with_allowing_once() -> None:
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        fake.runs.script = lambda text: [
            Steps.editable_approval("write_file", requirement_id="q1", path="a.txt"),
            *Steps.answer("ok"),
        ]
        session = await igni.sessions.create()
        async for event in session.send("write"):
            if isinstance(event, ApprovalRequested):
                always = Decision(action="confirm", choice="always", edited_args={"path": "b"})
                with pytest.raises(ValueError, match="allowing the call once"):
                    await event.decide({"q1": always})
                await event.approve()
    assert _sent_decisions(fake) == [
        [{"requirement_id": "q1", "action": "confirm", "choice": "once"}]
    ]


async def test_igni_says_what_an_edited_call_ran_with() -> None:
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        fake.runs.script = lambda text: [
            Steps.editable_approval("write_file", requirement_id="q1", path="a.txt"),
            *Steps.answer("ok"),
        ]
        session = await igni.sessions.create()
        seen: list[RequirementResolved] = []

        async def watch() -> None:
            async for event in session.events():
                if isinstance(event, RequirementResolved):
                    seen.append(event)
                    return

        watcher = asyncio.ensure_future(watch())
        await asyncio.sleep(0.05)
        async for event in session.send("write"):
            if isinstance(event, ApprovalRequested):
                await event.decide({"q1": Decision.allow_edited({"path": "b.txt"})})
        await asyncio.wait_for(watcher, 5)
    assert seen[0].edited is True
    assert seen[0].original_args == {"path": "a.txt"}
    assert seen[0].edited_args == {"path": "b.txt"}


async def test_ask_raises_when_igni_refuses_the_approver_s_changes() -> None:
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        fake.runs.refuse_edits = True
        fake.runs.script = lambda text: [
            Steps.editable_approval("write_file", requirement_id="q1", path="a.txt"),
            *Steps.answer("ok"),
        ]
        session = await igni.sessions.create()
        with pytest.raises(NotAllowed, match="do not fit the tool"):
            await session.ask("write", approve=lambda r: Decision.allow_edited({"path": "x"}))
