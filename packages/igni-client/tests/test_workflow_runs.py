"""A workflow run is read back and followed from any point, across a dropped socket.

Customer report D (FR1): a client that opened a session while a workflow
ran saw every event after it attached and none before, so for 32 minutes
it could not tell which phase the run was in. `session.workflows.get()`,
`runs()` and `events()` read what igni kept; `follow()` yields every
event after a point once, in order, and reads back what a dropped socket
missed. `FakeIgni.workflows` plays the runs as igni keeps them.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable

import pytest

from igni_client import IgniClient, MethodFailed, Person
from igni_client.backoff import Backoff
from igni_client.models import WorkflowEventRecord, WorkflowRunResponse
from igni_client.testing import FakeGateway, FakeIgni

TOKENS = {"t-ada": "person:u-ada"}


async def _until(condition: Callable[[], bool], timeout: float = 5.0) -> None:
    deadline = asyncio.get_running_loop().time() + timeout
    while not condition():
        if asyncio.get_running_loop().time() > deadline:
            raise TimeoutError("condition never held")
        await asyncio.sleep(0.01)


async def _the_first_32_minutes(fake: FakeIgni, session_id: str) -> str:
    """What the customer's run had said before the second client attached."""
    run_id = fake.workflows.start("nightly", session_id=session_id, args={"branch": "main"})
    await fake.workflows.emit(run_id, "workflow_started", {"args": {"branch": "main"}})
    await fake.workflows.emit(run_id, "phase_started", {"phase_id": "p1", "title": "Prepare"})
    await fake.workflows.emit(run_id, "log", {"phase_id": "p1", "text": "cloning main"})
    await fake.workflows.emit(
        run_id,
        "agent_started",
        {"id": "req_a", "label": "triage", "agent": "reviewer", "phase_id": "p1"},
    )
    return run_id


async def test_a_client_that_attaches_late_reads_the_phase_and_the_call_already_going() -> None:
    async with FakeIgni() as fake:
        run_id = await _the_first_32_minutes(fake, "s-ci")
        async with IgniClient(fake.local()) as igni:
            session = await igni.sessions.open("s-ci")

            run = await session.workflows.get(run_id)
            runs = await session.workflows.runs()

    assert (run.name, run.state, run.current_phase, run.last_seq) == (
        "nightly",
        "running",
        "Prepare",
        4,
    )
    assert run.args == {"branch": "main"}
    [call] = run.agent_calls
    assert (call.label, call.agent, call.state) == ("triage", "reviewer", "running")
    assert [line.text for line in run.logs] == ["cloning main"]
    assert [(r.workflow_run_id, r.state) for r in runs] == [(run_id, "running")]


async def test_follow_yields_what_came_before_then_what_comes_next_each_once() -> None:
    async with FakeIgni() as fake:
        run_id = await _the_first_32_minutes(fake, "s-ci")
        async with IgniClient(fake.local()) as igni:
            session = await igni.sessions.open("s-ci")
            seen: list[WorkflowEventRecord] = []

            async def follow() -> None:
                async for record in session.workflows.follow(run_id):
                    seen.append(record)

            following = asyncio.ensure_future(follow())
            await _until(lambda: len(seen) == 4)
            await fake.workflows.emit(
                run_id, "agent_completed", {"id": "req_a", "status": "completed"}
            )
            await fake.workflows.finish(run_id, {"flaky": 3})
            await asyncio.wait_for(following, 5)

    assert [r.run_seq for r in seen] == [1, 2, 3, 4, 5, 6]
    assert [r.type for r in seen][-2:] == ["agent_completed", "workflow_completed"]


async def test_follow_from_a_report_s_last_seq_yields_only_what_comes_after() -> None:
    async with FakeIgni() as fake:
        run_id = await _the_first_32_minutes(fake, "s-ci")
        async with IgniClient(fake.local()) as igni:
            session = await igni.sessions.open("s-ci")
            report = await session.workflows.get(run_id)
            await fake.workflows.fail(run_id, "boom")

            seen = [r async for r in session.workflows.follow(run_id, since=report.last_seq)]
            after = await session.workflows.get(run_id)

    assert [(r.run_seq, r.type) for r in seen] == [(5, "workflow_failed")]
    assert (after.state, after.error) == ("failed", "boom")


async def test_following_a_run_that_igni_lost_ends_once_what_was_kept_is_read() -> None:
    async with FakeIgni() as fake:
        run_id = await _the_first_32_minutes(fake, "s-ci")
        fake.workflows.interrupt(run_id)
        async with IgniClient(fake.local()) as igni:
            session = await igni.sessions.open("s-ci")

            seen = [r async for r in session.workflows.follow(run_id)]
            run = await session.workflows.get(run_id)

    assert [r.run_seq for r in seen] == [1, 2, 3, 4]
    assert run.state == "interrupted"


async def test_events_are_read_after_a_point() -> None:
    async with FakeIgni() as fake:
        run_id = await _the_first_32_minutes(fake, "s-ci")
        async with IgniClient(fake.local()) as igni:
            session = await igni.sessions.open("s-ci")

            every = await session.workflows.events(run_id)
            rest = await session.workflows.events(run_id, since=3)

    assert ([r.run_seq for r in every.events], every.more, every.last_seq) == (
        [1, 2, 3, 4],
        False,
        4,
    )
    assert [r.run_seq for r in rest.events] == [4]


async def test_an_unknown_run_is_a_failed_call() -> None:
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        session = await igni.sessions.create()

        with pytest.raises(MethodFailed, match="no workflow run 'wf_nope'"):
            await session.workflows.get("wf_nope")
        with pytest.raises(MethodFailed, match="no workflow run 'wf_nope'"):
            [r async for r in session.workflows.follow("wf_nope")]


async def test_a_run_started_by_this_client_is_read_and_followed() -> None:
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        session = await igni.sessions.create()
        fake.methods.answers["run_workflow"] = lambda args: WorkflowRunResponse(
            workflow_run_id=fake.workflows.start(
                args["name"], session_id=session.id, args=args["args"]
            ),
            name=args["name"],
        )
        started = await session.workflows.run("nightly", args={"n": 1})
        await fake.workflows.emit(started.workflow_run_id, "workflow_started", {"args": {"n": 1}})
        await fake.workflows.finish(started.workflow_run_id, 7)

        seen = [r async for r in session.workflows.follow(started.workflow_run_id)]
        run = await session.workflows.get(started.workflow_run_id)

    assert [r.type for r in seen] == ["workflow_started", "workflow_completed"]
    assert (run.state, run.result, run.args) == ("completed", 7, {"n": 1})


async def test_follow_reads_back_what_a_dropped_socket_missed_and_repeats_nothing() -> None:
    async with FakeIgni(gateway=FakeGateway(TOKENS)) as fake:
        client = IgniClient(fake.fleet(Person("t-ada")), backoff=Backoff(first=0.05))
        async with client as igni:
            session = await igni.sessions.create()
            run_id = await _the_first_32_minutes(fake, session.id)
            seen: list[WorkflowEventRecord] = []

            async def follow() -> None:
                async for record in session.workflows.follow(run_id):
                    seen.append(record)

            following = asyncio.ensure_future(follow())
            await _until(lambda: len(seen) == 4)

            # The line drops; the run goes on while nobody hears it.
            fake.socket.busy_next(1)
            await fake.socket.drop(1011)
            await fake.workflows.emit(run_id, "log", {"text": "while away 1"})
            await fake.workflows.emit(run_id, "log", {"text": "while away 2"})
            await _until(lambda: fake.socket.connections >= 3)

            await _until(lambda: len(seen) == 6)
            await fake.workflows.finish(run_id, None)
            await asyncio.wait_for(following, 5)

    assert [r.run_seq for r in seen] == [1, 2, 3, 4, 5, 6, 7]
    assert [r.payload.get("text") for r in seen[4:6]] == ["while away 1", "while away 2"]


async def test_a_push_that_skips_a_number_is_filled_from_what_igni_kept() -> None:
    async with FakeIgni() as fake:
        run_id = await _the_first_32_minutes(fake, "s-ci")
        async with IgniClient(fake.local()) as igni:
            session = await igni.sessions.open("s-ci")
            seen: list[WorkflowEventRecord] = []

            async def follow() -> None:
                async for record in session.workflows.follow(run_id):
                    seen.append(record)

            following = asyncio.ensure_future(follow())
            await _until(lambda: len(seen) == 4)
            # One event is kept but its push never arrives (as on a lost frame).
            lost = await fake.workflows.emit(run_id, "log", {"text": "lost"}, push=False)
            assert lost.run_seq == 5
            await fake.workflows.finish(run_id, None)
            await asyncio.wait_for(following, 5)

    assert [r.run_seq for r in seen] == [1, 2, 3, 4, 5, 6]


async def test_follow_goes_on_when_igni_moves_and_ends_a_run_that_did_not_survive() -> None:
    """A Fleet VM woken elsewhere is a new igni: the run's process is gone, its log is not."""
    async with (
        FakeIgni(gateway=FakeGateway(TOKENS)) as fake,
        IgniClient(fake.fleet(Person("t-ada")), backoff=Backoff(first=0.05)) as igni,
    ):
        session = await igni.sessions.create()
        run_id = await _the_first_32_minutes(fake, session.id)
        seen: list[WorkflowEventRecord] = []

        async def follow() -> None:
            async for record in session.workflows.follow(run_id):
                seen.append(record)

        following = asyncio.ensure_future(follow())
        await _until(lambda: len(seen) == 4)
        await fake.workflows.emit(run_id, "log", {"text": "just before"}, push=False)
        fake.workflows.interrupt(run_id)
        await fake.socket.move()
        await asyncio.wait_for(following, 5)
        run = await session.workflows.get(run_id)

    assert [r.run_seq for r in seen] == [1, 2, 3, 4, 5]
    assert run.state == "interrupted"
