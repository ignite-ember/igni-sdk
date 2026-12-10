"""Waiting for room in Fleet: `queued` frames, `on_queued`, `QueueTimedOut`, `Retry-After`, and the old ways.

The gateway is `FakeGateway` speaking the queue protocol with the
contract's own examples (``contracts/fleet-queue/``).
"""

from __future__ import annotations

import asyncio
import json
import time
from pathlib import Path
from typing import Any

import pytest
from pydantic import JsonValue

from igni_client import (
    Backoff,
    CommandOutput,
    CommandQueued,
    IgniClient,
    Person,
    PushNotification,
    QueueState,
    QueueTimedOut,
    Unavailable,
    VmState,
)
from igni_client.testing import FakeGateway, FakeIgni
from igni_client.testing.gateway import CONNECT_PATH, QUEUE_TIMEOUT_REASON

CONTRACT = Path(__file__).resolve().parents[3] / "contracts" / "fleet-queue"
TOKENS = {"t-ada": "person:u-ada"}
FAST = Backoff(attempts=3, first=0.01, most=0.02)


def example(name: str) -> dict[str, Any]:
    value: dict[str, Any] = json.loads((CONTRACT / name).read_text(encoding="utf-8"))
    return value


ORG = example("queued-frame.org_limit.example.json")
APP = example("queued-frame.app_limit.example.json")
MEMORY = example("queued-frame.memory.example.json")


def moved(frame: dict[str, Any], **changes: Any) -> dict[str, Any]:
    return {**frame, **changes}


def gateway() -> FakeGateway:
    return FakeGateway(TOKENS)


async def test_a_client_offers_the_queue_unless_told_not_to_and_is_then_turned_away_as_before() -> (
    None
):
    seen: list[QueueState] = []
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        async with IgniClient(fake.fleet(Person("t-ada"))):
            pass
        fake.gateway.hold_next([ORG], count=2)
        client = IgniClient(
            fake.fleet(Person("t-ada")), backoff=FAST, queue=False, on_queued=seen.append
        )
        async with client as igni:
            assert igni.client_id

        assert fake.gateway.offered == [["igni.v1", "igni.queue.v1"]] + [["igni.v1"]] * 3
        assert fake.socket.connections == 4, "two busy closes, then room"
    assert seen == []


async def test_queued_frames_before_welcome_are_watched_and_never_reach_events() -> None:
    seen: list[QueueState] = []
    current: list[QueueState | None] = []
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.hold_next([ORG, moved(ORG, position=3), moved(ORG, position=2), APP])
        client = IgniClient(fake.fleet(Person("t-ada")), backoff=Backoff(attempts=0))

        def watch(state: QueueState) -> None:
            seen.append(state)
            current.append(client.queue_state)

        client._conn.on_queued(watch)
        async with client as igni:
            assert igni.queue_state is None, "cleared once igni said welcome"
            assert fake.socket.connections == 1

    assert [(s.reason, s.position) for s in seen] == [
        ("org_limit", 4),
        ("org_limit", 3),
        ("org_limit", 2),
        ("app_limit", 2),
    ]
    assert current == seen, "queue_state is the state each callback is told"


async def test_on_queued_is_told_each_change_once() -> None:
    seen: list[int] = []
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.hold_next([ORG, ORG, moved(ORG, position=3), moved(ORG, position=3), ORG])
        async with IgniClient(
            fake.fleet(Person("t-ada")), on_queued=lambda s: seen.append(s.position)
        ):
            pass

    assert seen == [4, 3, 4]


async def test_each_queued_frame_gives_welcome_more_time() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.hold_next([ORG] * 5, gap=0.15)
        client = IgniClient(fake.fleet(Person("t-ada")), backoff=Backoff(attempts=0))
        client._conn.WELCOME_TIMEOUT = 0.4

        async with client as igni:
            assert igni.client_id, "welcomed after 0.6 s of frames, past a 0.4 s timeout"


async def test_a_gateway_that_goes_quiet_still_times_out() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.hold_next([ORG, ORG], gap=1.0)
        client = IgniClient(fake.fleet(Person("t-ada")), backoff=Backoff(attempts=0))
        client._conn.WELCOME_TIMEOUT = 0.3

        with pytest.raises(Unavailable, match="did not say welcome") as raised:
            await client.connect()
        await client.close()

    assert not isinstance(raised.value, QueueTimedOut)


async def test_a_queue_timeout_is_final_and_says_where_the_wake_stood() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.hold_next([ORG, moved(ORG, position=2)], ends="timeout")
        client = IgniClient(fake.fleet(Person("t-ada")), backoff=FAST)

        with pytest.raises(QueueTimedOut, match="queue_timeout") as raised:
            await client.connect()
        await client.close()

        assert fake.socket.connections == 1, "not retried by itself"
    assert isinstance(raised.value, Unavailable)
    assert raised.value.state is not None and raised.value.state.position == 2
    assert raised.value.queue == raised.value.state
    assert client.queue_state is None


async def test_a_queue_timeout_with_no_frame_has_no_state() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.hold_next([], ends="timeout")
        client = IgniClient(fake.fleet(Person("t-ada")), backoff=FAST)

        with pytest.raises(QueueTimedOut) as raised:
            await client.connect()
        await client.close()

    assert raised.value.state is None


async def test_requeued_while_igni_moves_then_welcomed_again() -> None:
    seen: list[QueueState] = []
    heard: list[str] = []
    async with (
        FakeIgni(gateway=gateway()) as fake,
        IgniClient(fake.fleet(Person("t-ada")), on_queued=seen.append) as igni,
    ):
        first = igni.client_id
        events = igni.events()
        listening = asyncio.ensure_future(anext(events))
        await asyncio.sleep(0.05)
        await fake.socket.move(queued=[MEMORY, moved(MEMORY, position=1, eta_s=10)])
        await fake.socket.broadcast(PushNotification(channel="after", payload={}))
        heard.append((await asyncio.wait_for(listening, 5)).type)
        await events.aclose()  # type: ignore[attr-defined]
        for _ in range(50):
            if igni.client_id != first:
                break
            await asyncio.sleep(0.02)

        assert igni.client_id != first
        assert igni.queue_state is None

    assert [(s.reason, s.eta_s) for s in seen] == [("memory", 30), ("memory", 10)]
    assert heard == ["push_notification"], "queued frames are the gateway's, not igni's"


async def test_a_queue_timeout_while_reconnecting_fails_the_client() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        async with IgniClient(fake.fleet(Person("t-ada")), backoff=FAST) as igni:
            fake.gateway.hold_next([APP], ends="timeout")
            await fake.socket.drop(1011)
            for _ in range(100):
                if fake.socket.connections >= 2 and igni._conn._lifecycle.failure is not None:
                    break
                await asyncio.sleep(0.02)

            with pytest.raises(QueueTimedOut) as raised:
                await igni.sessions.create()

        assert fake.socket.connections == 2, "the timeout is not retried"
    assert raised.value.state is not None and raised.value.state.reason == "app_limit"


async def test_a_request_made_while_the_new_socket_waits_for_room_fails_at_once() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        async with IgniClient(fake.fleet(Person("t-ada")), backoff=FAST) as igni:
            fake.gateway.hold_next([APP, APP], ends="timeout", gap=0.3)
            await fake.socket.drop(1011)
            while len(fake.gateway.offered) < 2:
                await asyncio.sleep(0.02)

            with pytest.raises(QueueTimedOut) as raised:
                await asyncio.wait_for(igni.sessions.create(), 5)

        assert fake.socket.connections == 2, "the timeout is not retried"
    assert raised.value.state is not None and raised.value.state.reason == "app_limit"


async def test_a_call_made_while_a_busy_handshake_is_retried_goes_out_when_it_is_let_in() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.answer_busy(CONNECT_PATH, example("busy-503.example.json"), retry_after=1)
        igni = IgniClient(fake.fleet(Person("t-ada")), backoff=FAST)
        connecting = asyncio.ensure_future(igni.connect())
        created = asyncio.ensure_future(igni.sessions.create())
        await connecting
        session = await asyncio.wait_for(created, 1)
        await igni.close()
    assert session.id


async def test_a_call_made_while_a_busy_socket_is_retried_goes_out_when_it_is_let_in() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        fake.socket.busy_next(1)
        igni = IgniClient(fake.fleet(Person("t-ada")), backoff=FAST)
        connecting = asyncio.ensure_future(igni.connect())
        created = asyncio.ensure_future(igni.sessions.create())
        await connecting
        session = await asyncio.wait_for(created, 1)
        await igni.close()
    assert session.id


async def test_a_queue_timeout_on_an_open_socket_is_final() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        async with IgniClient(fake.fleet(Person("t-ada")), backoff=FAST) as igni:
            await fake.socket.drop(1013, QUEUE_TIMEOUT_REASON, queued=[MEMORY])
            for _ in range(100):
                if igni._conn._lifecycle.failure is not None:
                    break
                await asyncio.sleep(0.02)

            with pytest.raises(QueueTimedOut) as raised:
                await igni.sessions.create()

        assert fake.socket.connections == 1, "not opened again"
    assert raised.value.state is not None and raised.value.state.reason == "memory"


async def test_a_busy_handshake_is_retried_no_sooner_than_retry_after() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.answer_busy(CONNECT_PATH, example("busy-503.example.json"), retry_after=1)
        client = IgniClient(fake.fleet(Person("t-ada")), backoff=FAST)

        started = time.monotonic()
        async with client as igni:
            waited = time.monotonic() - started
            assert igni.client_id

    assert waited >= 1.0, "the backoff alone waits 0.01 s"
    assert fake.gateway.offered[0] == fake.gateway.offered[1]


async def test_a_busy_handshake_says_where_the_wake_stood_and_how_long_to_wait() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.answer_busy(CONNECT_PATH, example("busy-503.example.json"), retry_after=7)
        client = IgniClient(fake.fleet(Person("t-ada")), backoff=Backoff(attempts=0))

        with pytest.raises(Unavailable, match="503") as raised:
            await client.connect()
        await client.close()

    assert raised.value.retry_after == 7
    assert raised.value.queue is not None
    assert (raised.value.queue.reason, raised.value.queue.position) == ("org_limit", 4)


async def test_a_busy_sign_in_says_where_the_wake_stood_and_how_long_to_wait() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.answer_busy("/v1/sign-in", example("busy-503.example.json"), retry_after=12)
        fake.gateway.answer_busy("/v1/sign-in", example("busy-503.unqueued.example.json"))
        client = IgniClient(fake.fleet(Person("t-ada")))

        with pytest.raises(Unavailable, match="503") as queued:
            await client.sign_in()
        with pytest.raises(Unavailable, match="503") as unqueued:
            await client.sign_in()
        signed = await client.sign_in()
        await client.close()

    assert queued.value.retry_after == 12
    assert queued.value.queue is not None and queued.value.queue.eta_s == 120
    assert (unqueued.value.retry_after, unqueued.value.queue) == (5, None)
    assert signed.ready


async def test_me_says_the_vm_is_queued_and_where() -> None:
    queued = example("me-queued.example.json")["vm"]
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.vm_states["person:u-ada"] = VmState.model_validate(queued)
        client = IgniClient(fake.fleet(Person("t-ada")))

        me = await client.me()
        await client.close()

    assert me.vm is not None and me.vm.state == "queued"
    assert me.vm.queue is not None
    assert (me.vm.queue.reason, me.vm.queue.position) == ("org_limit", 4)


async def test_a_command_s_queued_lines_come_in_its_output() -> None:
    line = example("command-queued-line.example.json")
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.queued_lines = [line, {"queued": {**line["queued"], "position": 1}}]
        client = IgniClient(fake.fleet(Person("t-ada")))

        run = await client.commands.run("ls")
        items = [item async for item in run]
        await client.close()

    queued = [i for i in items if isinstance(i, CommandQueued)]
    assert [q.queue.position for q in queued] == [3, 1]
    assert all((q.text, q.stream, q.data) == ("", "queued", b"") for q in queued)
    assert [i.text for i in items if isinstance(i, CommandOutput)] == ["ran ls\n"]
    assert run.queue_state is not None and run.queue_state.position == 1
    assert run.stdout == "ran ls\n" and run.finished is not None and run.finished.ok


async def test_a_queued_line_that_does_not_parse_is_passed_over() -> None:
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.queued_lines = [{"queued": {"reason": "org_limit"}}]
        client = IgniClient(fake.fleet(Person("t-ada")))

        run = await client.commands.run("ls")
        finished = await run.wait()
        await client.close()

    assert finished.ok and run.queue_state is None


async def test_a_failing_on_queued_callback_does_not_stop_the_connection(
    caplog: pytest.LogCaptureFixture,
) -> None:
    def broken(state: QueueState) -> None:
        raise RuntimeError("the display is gone")

    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.hold_next([ORG])
        async with IgniClient(fake.fleet(Person("t-ada")), on_queued=broken) as igni:
            assert igni.client_id

    assert "on_queued callback failed" in caplog.text


async def test_a_queued_frame_that_does_not_parse_still_gives_welcome_more_time() -> None:
    unreadable: dict[str, JsonValue] = {"type": "queued", "v": 1, "reason": "org_limit"}
    seen: list[QueueState] = []
    async with FakeIgni(gateway=gateway()) as fake:
        assert fake.gateway is not None
        fake.gateway.hold_next([unreadable] * 4, gap=0.15)
        client = IgniClient(
            fake.fleet(Person("t-ada")), backoff=Backoff(attempts=0), on_queued=seen.append
        )
        client._conn.WELCOME_TIMEOUT = 0.4

        async with client as igni:
            assert igni.client_id

    assert seen == []
