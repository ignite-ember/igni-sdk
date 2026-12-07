"""`AppVmEvents`: the times an app's own cloud VM was stopped without being saved.

`app.vm_events` on an `igni_service.app.IgniApp`, with the app's own token.
"""

from __future__ import annotations

import httpx
from pydantic import BaseModel, ValidationError

from igni_service.app_vm_profiles import AppCaller
from igni_service.errors import IgniUnavailable
from igni_service.urls import IgniPaths
from igni_service.vm_events import VmKilledEvent


class _VmKilledEventList(BaseModel):
    events: list[VmKilledEvent]


class AppVmEvents:
    """`GET /v1/vm/events`, as the app: its own VM's losses of the last 30 days."""

    def __init__(self, caller: AppCaller) -> None:
        self._caller = caller

    async def recent(self) -> list[VmKilledEvent]:
        """Newest first. An igni server before the route answers 404: none. Raises `IgniUnavailable`."""
        response = await self._caller.request("GET", IgniPaths.VM_EVENTS)
        if response.status_code == 404:
            return []
        if response.status_code != 200:
            raise IgniUnavailable(f"igni answered {response.status_code}")
        return self._parsed(response)

    @staticmethod
    def _parsed(response: httpx.Response) -> list[VmKilledEvent]:
        try:
            return _VmKilledEventList.model_validate(response.json()).events
        except (ValidationError, ValueError) as exc:
            raise IgniUnavailable("igni answered with something else") from exc
