"""How long to wait between attempts to open igni's socket."""

from __future__ import annotations

import random as _random
from collections.abc import Callable, Iterator

from pydantic import BaseModel, ConfigDict, Field

#: A source of uniform numbers in [0, 1): `random.random`, or a seeded `Random`'s.
Uniform = Callable[[], float]


class Backoff(BaseModel):
    """`attempts` waits, starting at `first` seconds and doubling up to `most`, each spread by `jitter`.

    Attempt `i` (from 0) waits `min(most, first * 2**i)`, multiplied by a
    random factor between `1 - jitter` and `1 + jitter`, so clients turned
    away together do not come back together. When the gateway said how long
    to wait (`Retry-After`, on an `Unavailable` as `retry_after`), the wait
    is at least that, multiplied by a factor between 1 and `1 + jitter`.
    """

    model_config = ConfigDict(frozen=True)

    attempts: int = 5
    first: float = 0.5
    most: float = 8.0
    jitter: float = Field(default=0.2, ge=0.0, le=1.0)

    def delay(
        self, attempt: int, retry_after: float | None = None, *, uniform: Uniform | None = None
    ) -> float:
        """The wait before attempt `attempt` (from 0), at least `retry_after` when it is given."""
        draw = uniform or _random.random
        base = min(self.most, self.first * 2.0 ** min(attempt, 64))
        wait = base * (1 - self.jitter + 2 * self.jitter * draw())
        if retry_after is None:
            return wait
        return max(wait, retry_after) * (1 + self.jitter * draw())

    def delays(self, *, uniform: Uniform | None = None) -> Iterator[float]:
        """The `attempts` waits, with no `Retry-After`."""
        for attempt in range(self.attempts):
            yield self.delay(attempt, uniform=uniform)


__all__ = ["Backoff", "Uniform"]
