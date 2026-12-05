"""One fake igni per test, a service wired to it, and the app around them."""

from __future__ import annotations

from collections.abc import AsyncIterator

import httpx
import pytest
from fastapi import Depends, FastAPI

from igni_service import IgniService, Member, Organisation, Person
from igni_service.testing import FakeIgni, ManualClock

ORG = "org-acme"
OTHER_ORG = "org-other"


@pytest.fixture(autouse=True)
def no_collector(monkeypatch: pytest.MonkeyPatch) -> None:
    """No test exports to a collector the developer's shell happens to name."""
    import os

    for name in [n for n in os.environ if n.startswith("OTEL_")]:
        monkeypatch.delenv(name)


@pytest.fixture
def clock() -> ManualClock:
    return ManualClock()


@pytest.fixture
def fake(clock: ManualClock) -> FakeIgni:
    fake = FakeIgni(clock=clock)
    fake.directory.add_organisation(
        Organisation(org_id=ORG, name="Acme", slug="acme", tenant_number=7, domains=["acme.test"])
    )
    fake.directory.add_member(
        ORG, Member(user_id="u-ada", email="ada@acme.test", name="Ada Lovelace", role="admin")
    )
    fake.directory.add_member(
        ORG, Member(user_id="u-max", email="max@acme.test", name="Max Planck")
    )
    fake.directory.add_member(ORG, Member(user_id="u-sam", email="sam@acme.test", name="Sam Patel"))
    fake.directory.add_member(
        ORG,
        Member(user_id="u-gone", email="gone@acme.test", name="Gone Person", status="deactivated"),
    )
    fake.directory.add_member(
        OTHER_ORG, Member(user_id="u-eve", email="eve@other.test", name="Eve")
    )
    return fake


@pytest.fixture
def igni(fake: FakeIgni) -> IgniService:
    return fake.service()


@pytest.fixture
def app(igni: IgniService) -> FastAPI:
    app = FastAPI(lifespan=igni.lifespan)
    igni.install(app)

    @app.get("/me")
    async def me(person: Person = Depends(igni.person)) -> Person:
        return person

    return app


@pytest.fixture
async def http(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://service.test") as client:
        yield client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}
