"""A program reads and switches a session's permission mode within what igni's policy allows."""

from __future__ import annotations

from typing import Any

import pytest

from igni_client import IgniClient, ModeRefused
from igni_client.models import RpcResponse
from igni_client.testing import FakeIgni

ALLOWED = ["default", "plan", "dontAsk"]


def _state(mode: str) -> dict[str, Any]:
    return {
        "mode": mode,
        "label": mode,
        "started_in": "default",
        "allowed": ALLOWED,
        "locked_by": "organisation",
    }


def _play(fake: FakeIgni) -> None:
    current = {"mode": "default"}

    def set_mode(args: dict[str, Any]) -> Any:
        if args["mode"] not in ALLOWED:
            return RpcResponse(
                error="Auto is not allowed by your organisation", code="mode_refused"
            )
        current["mode"] = args["mode"]
        return _state(current["mode"])

    fake.methods.answers["get_permission_mode"] = lambda args: _state(current["mode"])
    fake.methods.answers["set_permission_mode"] = set_mode


async def test_the_mode_is_read_with_what_the_policy_allows() -> None:
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        _play(fake)
        session = await igni.sessions.create()
        state = await session.mode.get()
    assert (state.mode, state.allowed, state.locked_by) == ("default", ALLOWED, "organisation")


async def test_the_mode_is_switched() -> None:
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        _play(fake)
        session = await igni.sessions.create()
        assert (await session.mode.set("dontAsk")).mode == "dontAsk"
        assert (await session.mode.get()).mode == "dontAsk"


async def test_a_mode_the_policy_refuses_raises_mode_refused() -> None:
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        _play(fake)
        session = await igni.sessions.create()
        with pytest.raises(ModeRefused, match="not allowed by your organisation"):
            await session.mode.set("bypassPermissions")
        assert (await session.mode.get()).mode == "default"
