"""Holding a VM awake: the keep-awake window an app asks igni server for.

`app.keep_awake` asks igni server to hold the app's own VM, or the VM
of one of its spaces, awake for a while. igni server keeps the deadline;
the window can be read, and given up.
"""

from __future__ import annotations

import pytest

from igni_service import IgniApp, IgniUnavailable, KeepAwakeRefused
from igni_service.testing import FakeIgni
from igni_service.urls import IgniPaths

from .conftest import ORG

APP_ID = "app-bot"
EXTERNAL_ID = "u-ada"


@pytest.fixture
async def app(fake: FakeIgni) -> IgniApp:
    return fake.app(APP_ID, org_id=ORG, name="Bot")


class TestHolding:
    async def test_it_asks_igni_server_for_the_seconds(self, app: IgniApp, fake: FakeIgni) -> None:
        await app.keep_awake.hold(1800)

        [seen] = fake.traffic.requests_to(IgniPaths.app_keep_awake(APP_ID))
        assert seen.method == "PUT"
        assert seen.json_body() == {"seconds": 1800}
        assert seen.headers["authorization"] == f"Bearer {await app.token()}"

    async def test_it_answers_whose_vm_and_until_when(self, app: IgniApp) -> None:
        held = await app.keep_awake.hold(1800)

        assert held.producer.kind == "app"
        assert held.producer.id == APP_ID
        assert held.seconds == 1800
        assert held.keep_awake_until > held.keep_awake_until.replace(year=2000)

    async def test_a_space_s_own_vm_is_asked_for_by_its_external_id(
        self, app: IgniApp, fake: FakeIgni
    ) -> None:
        held = await app.keep_awake.hold_space(EXTERNAL_ID, 600)

        [seen] = fake.traffic.requests_to(IgniPaths.app_space_keep_awake(APP_ID, EXTERNAL_ID))
        assert seen.method == "PUT" and seen.json_body() == {"seconds": 600}
        assert held.producer.kind == "space"
        assert held.producer.id != EXTERNAL_ID, "the space's own id, not the external one"

    async def test_asking_again_keeps_the_later_deadline(self, app: IgniApp) -> None:
        first = await app.keep_awake.hold(1800)
        again = await app.keep_awake.hold(60)

        assert again.keep_awake_until == first.keep_awake_until

    async def test_asking_for_more_extends_the_window(self, app: IgniApp) -> None:
        first = await app.keep_awake.hold(60)
        again = await app.keep_awake.hold(1800)

        assert again.keep_awake_until > first.keep_awake_until


class TestReading:
    async def test_the_window_is_read_from_igni_server(self, app: IgniApp, fake: FakeIgni) -> None:
        await app.keep_awake.hold(1800)

        held = await app.keep_awake.status()

        seen = fake.traffic.requests_to(IgniPaths.app_keep_awake(APP_ID))
        assert [s.method for s in seen] == ["PUT", "GET"]
        assert held is not None and held.seconds == 1800

    async def test_a_window_that_is_not_held_is_none(self, app: IgniApp) -> None:
        assert await app.keep_awake.status() is None

    async def test_a_space_s_window_is_read_too(self, app: IgniApp) -> None:
        await app.keep_awake.hold_space(EXTERNAL_ID, 600)

        held = await app.keep_awake.space_status(EXTERNAL_ID)

        assert held is not None and held.producer.kind == "space"


class TestGivingUp:
    async def test_the_window_is_given_up(self, app: IgniApp, fake: FakeIgni) -> None:
        await app.keep_awake.hold(1800)

        await app.keep_awake.release()

        seen = fake.traffic.requests_to(IgniPaths.app_keep_awake(APP_ID))
        assert [s.method for s in seen] == ["PUT", "DELETE"]
        assert await app.keep_awake.status() is None

    async def test_a_space_s_window_is_given_up_too(self, app: IgniApp) -> None:
        await app.keep_awake.hold_space(EXTERNAL_ID, 600)

        await app.keep_awake.release_space(EXTERNAL_ID)

        assert await app.keep_awake.space_status(EXTERNAL_ID) is None


class TestARefusal:
    @pytest.mark.parametrize("status", [400, 403, 422])
    async def test_a_refused_window_is_refused(
        self, app: IgniApp, fake: FakeIgni, status: int
    ) -> None:
        fake.traffic.fail(IgniPaths.app_keep_awake(APP_ID), status)

        with pytest.raises(KeepAwakeRefused) as raised:
            await app.keep_awake.hold(1800)

        assert raised.value.status == status
        assert raised.value.detail

    async def test_anything_else_is_unavailable(self, app: IgniApp, fake: FakeIgni) -> None:
        fake.traffic.fail(IgniPaths.app_keep_awake(APP_ID), 500)

        with pytest.raises(IgniUnavailable, match="igni answered 500"):
            await app.keep_awake.hold(1800)
