"""igni-client reads Fleet's queue fixtures (``contracts/fleet-queue/``) as the TypeScript client does.

Each receiver of the capacity contract parses every example, keeps what it
does not know, and — for the two clients here — parses them to the same
values: ``tests/data/queue-contract.parsed.json`` is what both produce,
and ``src/queueContract.test.ts`` holds the TypeScript client to it.
"""

from __future__ import annotations

import json
import random
from pathlib import Path
from typing import Any

import pytest

from igni_client import QUEUE_REASONS, Backoff, Me, QueueState
from igni_client.commands.wire import STREAM_LINE, QueuedLine
from igni_client.queue import BusyBody, retry_after

REPO = Path(__file__).resolve().parents[3]
CONTRACT = REPO / "contracts" / "fleet-queue"
PARSED = Path(__file__).parent / "data" / "queue-contract.parsed.json"

#: The backoff cases both clients compute: attempt, `Retry-After`, the uniform draws, and the backoff.
BACKOFF_CASES: list[dict[str, Any]] = [
    {"attempt": 0, "retry_after": None, "draws": [0.0]},
    {"attempt": 0, "retry_after": None, "draws": [0.5]},
    {"attempt": 2, "retry_after": None, "draws": [0.999]},
    {"attempt": 7, "retry_after": None, "draws": [0.25]},
    {"attempt": 1, "retry_after": 5, "draws": [0.5, 0.0]},
    {"attempt": 1, "retry_after": 5, "draws": [0.5, 0.75]},
    {"attempt": 4, "retry_after": 2, "draws": [1.0, 1.0]},
    {"attempt": 3, "retry_after": 60, "draws": [0.1, 0.9], "jitter": 0.5},
]


def load(name: str) -> dict[str, Any]:
    value: dict[str, Any] = json.loads((CONTRACT / name).read_text(encoding="utf-8"))
    return value


def frames() -> list[str]:
    return sorted(p.name for p in CONTRACT.glob("queued-frame.*.example.json"))


def draws(values: list[float]) -> Any:
    sequence = iter(values)
    return lambda: next(sequence)


def parsed() -> dict[str, Any]:
    """What igni-client reads from each example the client receives."""
    out: dict[str, Any] = {}
    for name in frames():
        state = QueueState.of_frame(load(name))
        assert state is not None
        out[name] = state.model_dump(mode="json")
    line = STREAM_LINE.validate_python(load("command-queued-line.example.json"))
    assert isinstance(line, QueuedLine)
    state = line.state()
    assert state is not None
    out["command-queued-line.example.json"] = state.model_dump(mode="json")
    for name in ("me-queued.example.json", "me-queued.running.example.json"):
        vm = Me.model_validate(load(name)).vm
        assert vm is not None
        queue = None if vm.queue is None else vm.queue.model_dump(mode="json")
        out[name] = {"state": vm.state, "signed_in": vm.signed_in, "queue": queue}
    for name in ("busy-503.example.json", "busy-503.unqueued.example.json"):
        busy = BusyBody.queue_of((CONTRACT / name).read_text(encoding="utf-8"))
        out[name] = None if busy is None else busy.model_dump(mode="json")
    out["backoff"] = [
        Backoff(jitter=case.get("jitter", 0.2)).delay(
            case["attempt"], case["retry_after"], uniform=draws(case["draws"])
        )
        for case in BACKOFF_CASES
    ]
    return out


def test_both_clients_read_the_examples_to_the_same_values() -> None:
    expected = json.loads(PARSED.read_text(encoding="utf-8"))

    assert parsed() == expected


@pytest.mark.parametrize("name", frames())
def test_every_queued_frame_example_parses_whole(name: str) -> None:
    frame = load(name)
    state = QueueState.of_frame(frame)

    assert state is not None
    assert state.reason == frame["reason"] and state.known_reason == frame["reason"]
    assert state.blocked_by == frame["blocked_by"]
    assert (state.position, state.limit, state.running) == (
        frame["position"],
        frame["limit"],
        frame["running"],
    )
    assert (state.priority, state.eta_s, state.max_wait_s, state.detail) == (
        frame["priority"],
        frame["eta_s"],
        frame["max_wait_s"],
        frame["detail"],
    )
    assert (
        state.since is not None
        and state.since.isoformat().replace("+00:00", "Z") == (frame["since"])
    )
    assert state.model_extra == {}, "type and v are the frame's, not the state's"


def test_the_four_reasons_are_the_contract_s() -> None:
    schema = load("queued-frame.schema.json")

    assert list(QUEUE_REASONS) == schema["properties"]["reason"]["enum"]
    assert sorted(f.split(".")[1] for f in frames()) == sorted(QUEUE_REASONS)


def test_a_receiver_keeps_a_newer_reason_and_a_field_it_does_not_know() -> None:
    frame = {**load("queued-frame.org_limit.example.json"), "reason": "gpu", "shard": "eu-2"}

    state = QueueState.of_frame(frame)

    assert state is not None
    assert (state.reason, state.known_reason) == ("gpu", "other")
    assert state.model_extra == {"shard": "eu-2"}


def test_a_frame_without_a_position_says_nothing() -> None:
    frame = load("queued-frame.memory.example.json")
    del frame["position"]

    assert QueueState.of_frame(frame) is None


def test_me_keeps_the_queued_state_and_its_queue() -> None:
    me = Me.model_validate(load("me-queued.example.json"))

    assert me.vm is not None and me.vm.state == "queued"
    assert me.vm.queue is not None
    assert (me.vm.queue.reason, me.vm.queue.position, me.vm.queue.eta_s) == ("org_limit", 4, None)
    assert me.vm.queue.blocked_by == [] and me.vm.queue.limit is None


def test_a_running_vm_has_no_queue_and_a_queue_that_does_not_parse_is_none() -> None:
    running = Me.model_validate(load("me-queued.running.example.json"))
    broken = load("me-queued.example.json")
    broken["vm"]["queue"] = {"reason": "org_limit"}

    assert running.vm is not None and running.vm.queue is None
    kept = Me.model_validate(broken).vm
    assert kept is not None and kept.state == "queued" and kept.queue is None


def test_the_busy_body_says_where_the_wake_stood_and_only_a_busy_one() -> None:
    queued = BusyBody.queue_of((CONTRACT / "busy-503.example.json").read_text(encoding="utf-8"))

    assert queued is not None
    assert (queued.reason, queued.position, queued.eta_s, queued.since) == (
        "org_limit",
        4,
        120,
        None,
    )
    assert BusyBody.queue_of(json.dumps(load("busy-503.unqueued.example.json"))) is None
    assert (
        BusyBody.queue_of('{"error": "refused", "queue": {"reason": "x", "position": 1}}') is None
    )
    assert BusyBody.queue_of("not json") is None


@pytest.mark.parametrize(
    ("header", "seconds"),
    [("5", 5.0), (" 60 ", 60.0), ("0", 0.0), ("2.5", 2.5), (None, None), ("", None)]
    + [("Wed, 21 Oct 2026 07:28:00 GMT", None), ("-3", None), ("nan", None), ("inf", None)],
)
def test_retry_after_is_read_as_seconds_or_not_at_all(
    header: str | None, seconds: float | None
) -> None:
    assert retry_after(header) == seconds


def test_jitter_stays_within_its_bounds() -> None:
    rng = random.Random(20261207)  # noqa: S311 — seeded draws for a repeatable test
    backoff = Backoff()

    for attempt in range(8):
        base = min(8.0, 0.5 * 2**attempt)
        for _ in range(200):
            assert base * 0.8 <= backoff.delay(attempt, uniform=rng.random) <= base * 1.2
            with_header = backoff.delay(attempt, 30, uniform=rng.random)
            assert 30 <= with_header <= max(base * 1.2, 30) * 1.2


def test_the_same_seed_gives_the_same_waits_and_no_jitter_gives_none() -> None:
    seeded = random.Random  # noqa: S311 — seeded draws for a repeatable test
    first = list(Backoff().delays(uniform=seeded(3).random))
    again = list(Backoff().delays(uniform=seeded(3).random))

    assert first == again
    assert len(set(first)) == 5
    assert list(Backoff(jitter=0).delays()) == [0.5, 1.0, 2.0, 4.0, 8.0]
    assert Backoff(jitter=0).delay(0, 7) == 7.0


def test_a_jitter_outside_zero_to_one_is_refused() -> None:
    with pytest.raises(ValueError, match="jitter"):
        Backoff(jitter=1.5)
