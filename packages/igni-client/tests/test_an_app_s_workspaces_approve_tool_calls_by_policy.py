"""An app reads how its workspaces' tool calls are approved, and runs a workflow in its own policy.

The ABB QA pilot's runner approved every tool call of its agents, because
a space is the app's own sandbox; when the runner stopped, the agents
stalled. An org admin now sets the app's approvals policy on igni server
(`ask`, `rules` or `sandbox`); the app reads it, and may run one workflow
in a policy of its own, never looser than its VM's (igni refuses that;
igni-core `docs/design/sandbox-approvals.md`).
"""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest

from igni_client import AppApprovals, IgniClient, NotAllowed
from igni_client.auth import App
from igni_client.testing import FakeIgni
from tests.test_auth_and_commands import IgniServer


class ApprovalsRoute:
    """igni server's `GET /v1/apps/{app_id}/approvals`, as it answers the app itself and nobody else."""

    def __init__(self) -> None:
        self.policy = "sandbox"
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.headers.get("Authorization") != "Bearer app:app-bot":
            return httpx.Response(403, json={"detail": "Only the app itself reads its approvals"})
        return httpx.Response(200, json={"approvals": self.policy})


@pytest.fixture
def route() -> ApprovalsRoute:
    return ApprovalsRoute()


def _app(tmp_path: Path, route: ApprovalsRoute, app_id: str = "app-bot") -> App:
    server = IgniServer()

    def answer(request: httpx.Request) -> httpx.Response:
        return route(request) if request.url.path.endswith("/approvals") else server(request)

    app = App(
        app_id,
        server="http://igni.test",
        key_file=App.generate_key(tmp_path / f"{app_id}.pem"),
        http=httpx.AsyncClient(transport=httpx.MockTransport(answer)),
    )
    server.jwks = app.public_jwks()
    return app


async def test_the_app_reads_the_policy_its_admin_set(
    tmp_path: Path, route: ApprovalsRoute
) -> None:
    app = _app(tmp_path, route)
    assert await app.approvals.get() == AppApprovals(approvals="sandbox")
    route.policy = "rules"
    assert (await app.approvals.get()).approvals == "rules"
    assert route.requests[-1].url.path == "/v1/apps/app-bot/approvals"


async def test_another_apps_policy_is_refused(tmp_path: Path, route: ApprovalsRoute) -> None:
    with pytest.raises(NotAllowed):
        await _app(tmp_path, route, app_id="other").approvals.get()


async def test_a_workflow_run_carries_its_own_policy() -> None:
    async with FakeIgni() as fake, IgniClient(fake.local()) as igni:
        session = await igni.sessions.create()
        fake.methods.answers["run_workflow"] = {"workflow_run_id": "wf-1", "name": "qa"}
        await session.workflows.run("qa", approvals="sandbox")
        await session.workflows.run("qa")

    sandboxed, default = [c.args for c in fake.methods.calls if c.method == "run_workflow"]
    assert sandboxed["approvals"] == "sandbox"
    assert default.get("approvals") is None, "a run without one runs in the session's mode"
