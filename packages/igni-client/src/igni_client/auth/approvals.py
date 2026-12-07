"""How the tool calls in an app's VMs are approved: the policy its org admin sets.

An org admin sets it on the app in igni server's portal: `ask` (a connected
client approves), `rules` (the group's rules decide, nothing waits) or
`sandbox` (every call runs; igni's safety check still stops a dangerous one).
It holds for the app's VM and its spaces'. A workflow run may take its own
(`session.workflows.run(name, approvals="sandbox")`), never looser than this.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Literal
from urllib.parse import quote

from pydantic import BaseModel, ConfigDict

from igni_client.auth.answers import parsed

if TYPE_CHECKING:  # `App` makes it; the import back is for the annotations only
    from igni_client.auth.app import App

ApprovalsPolicy = Literal["ask", "rules", "sandbox"]


class AppApprovals(BaseModel):
    """The app's policy, as its org admin set it."""

    model_config = ConfigDict(extra="ignore")

    approvals: ApprovalsPolicy


class ApprovalPolicies:
    """Read the approvals policy of the app's VMs."""

    def __init__(self, app: App) -> None:
        self._app = app

    async def get(self) -> AppApprovals:
        """The app's policy, which its org admin sets."""
        what = "reading the app's approvals"
        path = f"/v1/apps/{quote(self._app.app_id, safe='')}/approvals"
        return parsed(await self._app.request("GET", path, what=what), AppApprovals, what=what)
