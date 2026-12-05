"""A space's secrets: named values its agents' shell commands get, set by the app."""

from __future__ import annotations

import re
from typing import TYPE_CHECKING
from urllib.parse import quote

from pydantic import BaseModel, ConfigDict

from igni_client.auth.answers import checked, parsed

if TYPE_CHECKING:  # `Spaces` makes them; the import back is for the annotations only
    from igni_client.auth.app import App

#: What igni server accepts as a secret's name: an environment variable's.
_NAME = re.compile(r"[A-Z_][A-Z0-9_]{0,127}")


class SecretName(BaseModel):
    """One secret a space holds, without its value: igni server never answers a value."""

    model_config = ConfigDict(extra="ignore")

    name: str
    updated_at: str = ""


class SecretNameList(BaseModel):
    """The secrets a space holds."""

    model_config = ConfigDict(extra="ignore")

    secrets: list[SecretName]


class SecretValue(BaseModel):
    """The body that sets a secret."""

    value: str


class SpaceSecrets:
    """The secrets of one space: set, list and delete them.

    The space's VM gets them as environment variables in its agents' shell
    commands, masked in anything they print; deleting the space deletes them.
    """

    def __init__(self, app: App, external_id: str) -> None:
        self._app = app
        self._external_id = external_id

    async def set(self, name: str, value: str) -> None:
        """Set `name` to `value`, replacing what it held."""
        if not value:
            raise ValueError("a secret's value is not empty")
        what = f"setting the secret {_checked_name(name)}"
        response = await self._app.request(
            "PUT", self._path(name), what=what, json=SecretValue(value=value)
        )
        checked(response, what=what)

    async def list(self) -> list[SecretName]:
        """The names this space holds, never their values."""
        what = "listing a space's secrets"
        response = await self._app.request("GET", self._path(), what=what)
        return parsed(response, SecretNameList, what=what).secrets

    async def delete(self, name: str) -> None:
        """Delete `name`; nothing happens when the space does not hold it."""
        what = f"deleting the secret {_checked_name(name)}"
        response = await self._app.request("DELETE", self._path(name), what=what)
        if response.status_code != 404:
            checked(response, what=what)

    def _path(self, name: str = "") -> str:
        app_id = quote(self._app.app_id, safe="")
        base = f"/v1/apps/{app_id}/spaces/{quote(self._external_id, safe='')}/secrets"
        return f"{base}/{name}" if name else base


def _checked_name(name: str) -> str:
    if not _NAME.fullmatch(name):
        raise ValueError(
            "a secret's name is an environment variable's: A-Z, 0-9 and _, not starting with a digit"
        )
    return name
