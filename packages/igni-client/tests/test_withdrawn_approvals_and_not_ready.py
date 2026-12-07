"""An approval that stops waiting, and a call igni cannot answer yet.

Customer B2: after `cancel()` and `send(force=True)`, the new run's stream
offered the cancelled run's approval; `approve()` was refused with
"Unknown requirement" and the loop ended in `NotAllowed`, while the new run
went on. An approval that stopped waiting — its run cancelled, or answered
by another client first — is now an `ApprovalWithdrawn` in the loop, and
the loop goes on; one igni has already said is gone is not offered, and an
answer to it is not sent.

Customer B5: right after a VM restarted, `session.models.switch()` was
refused as an unknown model, against an empty list, because igni server's
model list had not come yet. igni now answers `not_ready`; the client asks
again by itself for a while, and raises `NotReady` (an `Unavailable`) only
when igni is still not ready.
"""

from __future__ import annotations

import asyncio

import pytest

from igni_client import (
    ApprovalRequested,
    ApprovalWithdrawn,
    ContentDelta,
    IgniClient,
    NotAllowed,
    NotReady,
    RunCompleted,
    Unavailable,
)
from igni_client.calls import Caller
from igni_client.events import ErrorMessage, Requirement, RequirementResolved, RunPaused
from igni_client.testing import Delay, FakeIgni, Steps
from igni_client.wire import Event

OLD = "req-old"


def _stale_pause() -> RunPaused:
    """The cancelled run's approval, relayed in a later run's stream."""
    return RunPaused(
        run_id="r-old",
        requirements=[Requirement(requirement_id=OLD, tool_name="deploy", friendly_name="deploy")],
    )


async def _until(condition: object, timeout: float = 5.0) -> None:
    async def wait() -> None:
        while not condition():  # type: ignore[operator]
            await asyncio.sleep(0.01)

    await asyncio.wait_for(wait(), timeout)


async def test_answering_an_approval_igni_no_longer_has_is_a_withdrawal_and_the_run_goes_on() -> (
    None
):
    async with FakeIgni() as fake:
        fake.runs.script = lambda _: [
            Steps.answer("working")[0],
            _stale_pause(),
            Delay(seconds=0.1),
            *Steps.answer("finished")[1:],
        ]
        async with IgniClient(fake.local()) as igni:
            session = await igni.sessions.create()
            events = []
            async for event in session.send("start again", force=True):
                if isinstance(event, ApprovalRequested):
                    await event.approve()
                events.append(event)

    withdrawn = [e for e in events if isinstance(e, ApprovalWithdrawn)]
    assert [w.requirement_ids for w in withdrawn] == [[OLD]]
    assert withdrawn[0].reason == f"Unknown requirement: {OLD}"
    assert "finished" in "".join(e.text for e in events if isinstance(e, ContentDelta))
    assert isinstance(events[-1], RunCompleted), "the new run's stream is followed to its end"


@pytest.mark.parametrize("code", ["unknown_requirement", ""])
async def test_igni_s_refusal_of_a_gone_approval_is_read_with_or_without_its_code(
    code: str,
) -> None:
    refusal = ErrorMessage(text=f"Unknown requirement: {OLD}", code=code)
    async with FakeIgni() as fake:
        fake.runs.script = lambda _: [Steps.approval("deploy"), refusal, *Steps.answer("ok")]
        async with IgniClient(fake.local()) as igni:
            session = await igni.sessions.create()
            reply = await asyncio.wait_for(session.ask("deploy", approve=True), timeout=5)

    assert str(reply) == "ok"


async def test_any_other_refusal_of_an_answer_still_raises_not_allowed() -> None:
    async with FakeIgni() as fake:
        fake.runs.script = lambda _: [
            Steps.approval("deploy"),
            ErrorMessage(text="Unknown requirement: x", code="forbidden"),
        ]
        async with IgniClient(fake.local()) as igni:
            session = await igni.sessions.create()
            with pytest.raises(NotAllowed):
                await session.ask("deploy", approve=True)


async def test_an_approval_a_cancel_withdrew_is_not_answered_and_the_loop_says_so() -> None:
    async with FakeIgni() as fake:
        fake.runs.script = lambda _: [Steps.approval("deploy"), *Steps.answer("deployed")]
        async with IgniClient(fake.local()) as igni:
            session = await igni.sessions.create()
            events = []
            watcher = igni._conn.router.listen()
            async for event in session.send("deploy"):
                events.append(event)
                if isinstance(event, ApprovalRequested):
                    await session.cancel()
                    await _until(lambda: _seen_resolved(watcher))
                    await event.approve()

    assert fake.runs.decisions == [], "nothing was sent for an approval igni had withdrawn"
    withdrawn = [e for e in events if isinstance(e, ApprovalWithdrawn)]
    assert [w.requirement_ids for w in withdrawn] == [["req-deploy"]]
    assert "nothing was sent" in withdrawn[0].reason


async def test_an_approval_another_client_answered_first_is_not_answered_again() -> None:
    async with FakeIgni() as fake:
        fake.runs.script = lambda _: [Steps.approval("deploy"), *Steps.answer("deployed")]
        async with IgniClient(fake.local()) as mine, IgniClient(fake.local()) as theirs:
            session = await mine.sessions.create()
            elsewhere = await theirs.sessions.open(session.id)
            watcher = mine._conn.router.listen()

            async def approve_first() -> None:
                async for seen in elsewhere.events():
                    if isinstance(seen, ApprovalRequested):
                        await seen.approve()
                        return

            answering = asyncio.ensure_future(approve_first())
            await asyncio.sleep(0.05)
            events = []
            async for event in session.send("deploy"):
                events.append(event)
                if isinstance(event, ApprovalRequested):
                    await asyncio.wait_for(answering, 5)
                    await _until(lambda: _seen_resolved(watcher))
                    await event.approve()

    assert len(fake.runs.decisions) == 1, "only the other client's answer went"
    assert any(isinstance(e, ApprovalWithdrawn) for e in events)


async def test_a_pause_igni_already_withdrew_is_not_offered() -> None:
    async with FakeIgni() as fake:
        fake.runs.script = lambda _: [
            Steps.answer("working")[0],
            # A new message withdraws the approvals of the run it moves on from.
            RequirementResolved(requirement_id=OLD),
            Delay(seconds=0.05),
            _stale_pause(),
            *Steps.answer("finished")[1:],
        ]
        async with IgniClient(fake.local()) as igni:
            session = await igni.sessions.create()
            events = [e async for e in session.send("again", force=True)]

    assert not any(isinstance(e, ApprovalRequested) for e in events)
    assert isinstance(events[-1], RunCompleted)


def _seen_resolved(watcher: asyncio.Queue[Event]) -> bool:
    while not watcher.empty():
        if isinstance(watcher.get_nowait(), RequirementResolved):
            return True
    return False


async def test_a_call_igni_cannot_answer_yet_is_asked_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(Caller, "NOT_READY_PAUSE", 0.01)
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        session = await igni.sessions.create()
        fake.methods.not_ready_for(2)
        switched = await session.models.switch("igni-1")

    assert switched.text == "Switched to igni-1"
    assert [c.method for c in fake.methods.calls].count("switch_model") == 3


async def test_a_call_igni_is_still_not_ready_for_raises_not_ready(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(Caller, "NOT_READY_PAUSE", 0.01)
    monkeypatch.setattr(Caller, "NOT_READY_PATIENCE", 0.05)
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        session = await igni.sessions.create()
        fake.methods.not_ready_for(1000)
        with pytest.raises(NotReady) as raised:
            await session.models.switch("igni-1")

    assert isinstance(raised.value, Unavailable), "trying again later may work"
    assert "model list has not arrived" in str(raised.value)
    assert "Unknown model" not in str(raised.value)
