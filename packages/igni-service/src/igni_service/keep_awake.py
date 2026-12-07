"""Holding a producer's VM awake: the window an app asks igni server for.

A Fleet VM sleeps when nothing needs it, and waking it takes seconds. An
app that will need its own VM, or the VM of one of its spaces, again
soon asks igni server to hold it awake: igni server keeps the deadline
and passes it on the producer feed, and the node agent enforces it.

The app's own VM is `PUT /v1/apps/{app_id}/keep-awake`; a space's is
`PUT /v1/apps/{app_id}/spaces/{external_id}/keep-awake`. Asking again
extends the window: the later deadline is the one kept. Reading it and
giving it up are `GET` and `DELETE` on the same paths.
"""

from __future__ import annotations

import contextlib
from datetime import datetime
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from igni_service.app_vm_profiles import AppCaller
from igni_service.errors import IgniUnavailable, KeepAwakeRefused
from igni_service.urls import IgniPaths

KeepAwakeKind = Literal["app", "space"]
"""Whose VM a window is for: the app's own, or one of its spaces'."""


class KeepAwakeProducer(BaseModel):
    """Whose VM the window is for: the app's own, or one of its spaces'."""

    model_config = ConfigDict(extra="forbid", use_attribute_docstrings=True)

    kind: KeepAwakeKind
    """`app` or `space`."""
    id: str = Field(min_length=1)
    """The app's id, or the space's own id — not the external id the app used."""


class KeepAwakeRequest(BaseModel):
    """What an app asks for: how long the VM stays awake."""

    model_config = ConfigDict(extra="forbid", use_attribute_docstrings=True)

    seconds: int = Field(ge=1)
    """How long the VM stays awake, in seconds."""

    def body(self) -> dict[str, object]:
        """The JSON igni is sent."""
        return self.model_dump(mode="json")


class KeepAwakeWindow(BaseModel):
    """The window igni server holds: whose VM, and until when."""

    model_config = ConfigDict(extra="forbid", use_attribute_docstrings=True)

    producer: KeepAwakeProducer
    """Whose VM the window is for."""
    keep_awake_until: datetime
    """When the VM stays awake until."""
    seconds: int
    """The window's length, in seconds."""


def refusal(response: httpx.Response) -> KeepAwakeRefused:
    """igni's own words for a refusal: its `detail`, or the body.

    Args:
        response: igni's refusing answer.
    """
    detail: object = response.text
    with contextlib.suppress(ValueError, AttributeError):
        detail = response.json().get("detail", detail)
    return KeepAwakeRefused(response.status_code, str(detail))


class AppKeepAwake:
    """The keep-awake windows an app holds: its own VM's, and those of its spaces'.

    Args:
        app_id: The app's id, as an org admin registered it: whose windows these are.
        caller: What calls igni as this app: `IgniApp.request`.
    """

    def __init__(self, app_id: str, caller: AppCaller) -> None:
        self._app_id = app_id
        self._caller = caller

    async def hold(self, seconds: int) -> KeepAwakeWindow:
        """Hold this app's own VM awake for `seconds`.

        Asking again extends the window: the later deadline is kept.

        Args:
            seconds: How long the VM stays awake, in seconds.
        """
        wanted = KeepAwakeRequest(seconds=seconds)
        response = await self._caller.request(
            "PUT", IgniPaths.app_keep_awake(self._app_id), json=wanted.body()
        )
        if response.status_code == 200:
            return self._parsed(response, KeepAwakeWindow)
        raise self._failed(response)

    async def hold_space(self, external_id: str, seconds: int) -> KeepAwakeWindow:
        """Hold the VM of the space `external_id` awake for `seconds`.

        Args:
            external_id: The end user's id, as the app knows them: whose space's
                VM the window is for.
            seconds: How long the VM stays awake, in seconds.
        """
        wanted = KeepAwakeRequest(seconds=seconds)
        response = await self._caller.request(
            "PUT",
            IgniPaths.app_space_keep_awake(self._app_id, external_id),
            json=wanted.body(),
        )
        if response.status_code == 200:
            return self._parsed(response, KeepAwakeWindow)
        raise self._failed(response)

    async def status(self) -> KeepAwakeWindow | None:
        """The window this app's own VM holds now; `None` when it holds none."""
        response = await self._caller.request("GET", IgniPaths.app_keep_awake(self._app_id))
        if response.status_code == 404:
            return None
        if response.status_code == 200:
            return self._parsed(response, KeepAwakeWindow)
        raise self._failed(response)

    async def space_status(self, external_id: str) -> KeepAwakeWindow | None:
        """The window the space `external_id`'s VM holds now; `None` when it holds none.

        Args:
            external_id: The end user's id, as the app knows them: whose space's
                VM the window is for.
        """
        response = await self._caller.request(
            "GET", IgniPaths.app_space_keep_awake(self._app_id, external_id)
        )
        if response.status_code == 404:
            return None
        if response.status_code == 200:
            return self._parsed(response, KeepAwakeWindow)
        raise self._failed(response)

    async def release(self) -> None:
        """Let this app's own VM sleep as soon as it is done."""
        response = await self._caller.request("DELETE", IgniPaths.app_keep_awake(self._app_id))
        if response.status_code == 204:
            return
        raise self._failed(response)

    async def release_space(self, external_id: str) -> None:
        """Let the space `external_id`'s VM sleep as soon as it is done.

        Args:
            external_id: The end user's id, as the app knows them: whose space's
                VM the window is for.
        """
        response = await self._caller.request(
            "DELETE", IgniPaths.app_space_keep_awake(self._app_id, external_id)
        )
        if response.status_code == 204:
            return
        raise self._failed(response)

    @staticmethod
    def _parsed[M: BaseModel](response: httpx.Response, model: type[M]) -> M:
        try:
            return model.model_validate(response.json())
        except (ValidationError, ValueError) as exc:
            raise IgniUnavailable("igni answered with something else") from exc

    @staticmethod
    def _failed(response: httpx.Response) -> Exception:
        if 400 <= response.status_code < 500 and response.status_code != 429:
            return refusal(response)
        return IgniUnavailable(f"igni answered {response.status_code}")


__all__ = [
    "AppKeepAwake",
    "KeepAwakeKind",
    "KeepAwakeProducer",
    "KeepAwakeRequest",
    "KeepAwakeWindow",
]
