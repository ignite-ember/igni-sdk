"""`app.vm_events`: when the app's own cloud VM was stopped without being saved, and what that cost."""

from __future__ import annotations

import httpx
import pytest

from igni_service import IgniApp, IgniUnavailable, VmKilledEvent
from igni_service.testing import FakeIgni
from igni_service.urls import IgniPaths

from .answers import answer
from .conftest import ORG

SUMMARY = (
    "This workspace's VM was stopped at 21:14 UTC on 6 Dec 2026 because the server it runs on ran out of "
    "memory. It starts again from a clean boot: files saved in the workspace were kept, running processes were not."
)
EVENT = {
    "event_id": "vmk-1",
    "org_id": ORG,
    "producer": {"kind": "app", "id": "app-bot"},
    "incarnation": "app-bot",
    "at": "2026-12-06T21:14:05Z",
    "reason": "oom",
    "oom": "node_agent",
    "exit_code": None,
    "signal": None,
    "next_start": "clean_boot",
    "processes_lost": True,
    "summary": SUMMARY,
    "recorded_at": "2026-12-06T21:14:20Z",
}


@pytest.fixture
async def app(fake: FakeIgni) -> IgniApp:
    return fake.app("app-bot", org_id=ORG, name="Bot")


async def test_the_apps_losses_are_read_with_its_own_token(
    app: IgniApp, fake: FakeIgni, monkeypatch: pytest.MonkeyPatch
) -> None:
    answer(monkeypatch, IgniPaths.VM_EVENTS, lambda: httpx.Response(200, json={"events": [EVENT]}))

    events = await app.vm_events.recent()

    assert events == [VmKilledEvent.model_validate(EVENT)]
    assert (events[0].reason, events[0].next_start, events[0].processes_lost) == (
        "oom",
        "clean_boot",
        True,
    )
    assert events[0].summary == SUMMARY
    asked = [r for r in fake.traffic.seen if r.path == IgniPaths.VM_EVENTS]
    assert len(asked) == 1
    assert asked[0].method == "GET"
    assert asked[0].headers["authorization"].startswith("Bearer ")


async def test_an_igni_server_before_the_route_means_none(
    app: IgniApp, monkeypatch: pytest.MonkeyPatch
) -> None:
    answer(
        monkeypatch, IgniPaths.VM_EVENTS, lambda: httpx.Response(404, json={"detail": "Not Found"})
    )

    assert await app.vm_events.recent() == []


@pytest.mark.parametrize("status", [403, 429, 500, 503])
async def test_anything_else_is_unavailable(
    app: IgniApp, monkeypatch: pytest.MonkeyPatch, status: int
) -> None:
    answer(monkeypatch, IgniPaths.VM_EVENTS, lambda: httpx.Response(status, json={"detail": "no"}))

    with pytest.raises(IgniUnavailable, match=f"igni answered {status}"):
        await app.vm_events.recent()


async def test_an_answer_that_is_not_a_list_of_events_is_unavailable(
    app: IgniApp, monkeypatch: pytest.MonkeyPatch
) -> None:
    answer(
        monkeypatch,
        IgniPaths.VM_EVENTS,
        lambda: httpx.Response(200, json={"events": [{"event_id": "x"}]}),
    )

    with pytest.raises(IgniUnavailable, match="something else"):
        await app.vm_events.recent()


@pytest.mark.parametrize(
    ("field", "word"),
    [("reason", "cgroup_kill"), ("oom", "host_balloon"), ("next_start", "rebuilt_image")],
)
async def test_a_word_a_newer_fleet_adds_is_kept_and_the_list_survives(
    app: IgniApp, monkeypatch: pytest.MonkeyPatch, field: str, word: str
) -> None:
    newer = {**EVENT, "event_id": "vmk-2", field: word}
    answer(
        monkeypatch,
        IgniPaths.VM_EVENTS,
        lambda: httpx.Response(200, json={"events": [newer, EVENT]}),
    )

    events = await app.vm_events.recent()

    assert [e.event_id for e in events] == ["vmk-2", "vmk-1"]
    assert getattr(events[0], field) == word
    assert getattr(events[1], field) == EVENT[field]


def test_the_known_words_are_today_s() -> None:
    from igni_service import KILL_REASONS, NEXT_STARTS, OOM_VICTIMS

    assert KILL_REASONS == (
        "oom",
        "agent_restart",
        "agent_stop",
        "node_restart",
        "firecracker_exit",
    )
    assert OOM_VICTIMS == ("node_agent", "vm", "vm_limit")
    assert NEXT_STARTS == ("snapshot", "clean_boot")
