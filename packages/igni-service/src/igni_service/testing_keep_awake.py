"""`FakeIgni`'s keep-awake windows: what an app holds, and until when.

What `FakeIgni.keep_awake` keeps, with igni server's rules: a window per
producer — an app's own VM, or one of its spaces' — that a `PUT` extends
(the later deadline is the one kept), a `GET` reads, and a `DELETE` gives
up. A space is named by the id igni server gave it, which is not the
external id the app knows it by.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from pydantic import BaseModel, ConfigDict


class FakeWindow(BaseModel):
    """One window the fake holds: until when, and for how long."""

    model_config = ConfigDict(use_attribute_docstrings=True)

    until: datetime
    """When the VM stays awake until."""
    seconds: int
    """The window's length, in seconds."""


class FakeKeepAwake:
    """The keep-awake windows the fake holds, one per producer.

    Args:
        clock: The wall clock a window's deadline is read from; ``FakeIgni``
            hands it its own, so a test can move it.
    """

    def __init__(self, *, clock: Callable[[], float] = time.time) -> None:
        self._clock = clock
        self.windows: dict[tuple[str, str], FakeWindow] = {}
        """The window each producer holds, by `(kind, id)`."""

    def hold(self, kind: str, producer_id: str, seconds: int) -> FakeWindow:
        """Hold `producer_id`'s VM awake for `seconds`; the later deadline is kept.

        Args:
            kind: `app` or `space`.
            producer_id: The app's id, or the space's own id.
            seconds: How long the VM stays awake, in seconds.
        """
        until = self._now() + timedelta(seconds=seconds)
        kept = self.windows.get((kind, producer_id))
        if kept is not None and kept.until > until:
            return kept
        window = FakeWindow(until=until, seconds=seconds)
        self.windows[(kind, producer_id)] = window
        return window

    def until(self, kind: str, producer_id: str) -> FakeWindow | None:
        """The window `producer_id` holds; `None` when it holds none.

        Args:
            kind: `app` or `space`.
            producer_id: The app's id, or the space's own id.
        """
        return self.windows.get((kind, producer_id))

    def release(self, kind: str, producer_id: str) -> None:
        """Give up `producer_id`'s window; its VM may sleep as soon as it is done.

        Args:
            kind: `app` or `space`.
            producer_id: The app's id, or the space's own id.
        """
        self.windows.pop((kind, producer_id), None)

    def space_id(self, external_id: str) -> str:
        """The id igni server knows a space by, as it names it.

        Args:
            external_id: The end user's id, as the app knows them.
        """
        return f"sp-{external_id}"

    def reset(self) -> None:
        """Forget every window."""
        self.windows.clear()

    def _now(self) -> datetime:
        return datetime.fromtimestamp(self._clock(), UTC)


__all__ = ["FakeKeepAwake", "FakeWindow"]
