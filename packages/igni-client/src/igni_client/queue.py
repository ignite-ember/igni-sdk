"""Waiting for room in Fleet: the gateway's `queued` frames, and what they say.

When Fleet has no room for a VM — the organisation, the app or the VM
profile is at its running limit, or no server has the memory — the gateway
queues the wake instead of turning the client away. A client that offers the
`igni.queue.v1` subprotocol beside `igni.v1` is told so while it waits: a
`queued` frame as soon as it joins the queue, another on each change of its
reason, position or estimate, and one every few seconds besides. Each run
of frames ends with igni's `welcome` (placed) or a close: `1013
queue_timeout` once the organisation's longest wait has passed.

The frames are the gateway's, not igni's: they are never routed to a
session or to `IgniClient.events()`. `GET /v1/me` says the same of a VM
that is waiting (`VmState.queue`), and `POST /v1/commands` streams it as
`{"queued": …}` lines (`CommandQueued`).
"""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, JsonValue, ValidationError
from websockets.typing import Subprotocol

#: The subprotocol a client offers beside `igni.v1` to be told it is waiting.
QUEUE_SUBPROTOCOL = Subprotocol("igni.queue.v1")
#: The `type` of the gateway's frame while a wake waits.
QUEUED = "queued"
#: The reasons the gateway's version 1 sends; a newer word is kept as sent.
QUEUE_REASONS = ("org_limit", "profile_limit", "app_limit", "memory")
#: The stable word a `1013` close leads with when the organisation's longest wait passed.
QUEUE_TIMEOUT = "queue_timeout"


class QueueState(BaseModel):
    """Where a wake stands in Fleet's queue, as the gateway last said.

    `reason` is the first scope that blocks it — `org_limit`, `profile_limit`
    or `app_limit` — or `memory` when no server has room; `blocked_by` every
    scope that blocks it, broadest first. `position` is 1-based. `eta_s` is
    an estimate in seconds, given only once the gateway has seen enough
    wakes admitted (a wake of higher priority that arrives later can still
    overtake), else `None`. `limit` and `running` are the blocking scope's
    figures (`None` for `memory`), `priority` the wake's base priority, 1 to 9,
    `max_wait_s` the organisation's longest wait, and `detail` a sentence for
    a person (`memory` only). Fields the gateway adds later are kept.

    `GET /v1/me` and the `503 busy` body carry fewer fields: what they leave
    out is empty, and the 503 body has no `since`.
    """

    model_config = ConfigDict(extra="allow")

    reason: str
    blocked_by: list[str] = []
    position: int
    limit: int | None = None
    running: int | None = None
    priority: int | None = None
    #: When the wake first joined the queue; `None` only in a `503 busy` body.
    since: datetime | None = None
    eta_s: int | None = None
    max_wait_s: int | None = None
    detail: str | None = None

    @property
    def known_reason(self) -> str:
        """`reason` when it is one of `QUEUE_REASONS`, else `other`: what to show for a newer word."""
        return self.reason if self.reason in QUEUE_REASONS else "other"

    @classmethod
    def of_frame(cls, frame: dict[str, Any]) -> QueueState | None:
        """The state a `queued` frame (or a `{"queued": …}` line's object) says, or `None` when it says none."""
        fields = {k: v for k, v in frame.items() if k not in ("type", "v")}
        try:
            return cls.model_validate(fields)
        except ValidationError:
            return None


class BusyBody(BaseModel):
    """The gateway's `503 busy` body: `queue` says where the wake stood, when it had queued."""

    model_config = ConfigDict(extra="ignore")

    error: JsonValue = None
    queue: JsonValue = None

    @classmethod
    def queue_of(cls, body: str | bytes | dict[str, Any]) -> QueueState | None:
        """The `queue` of a busy body (its text, or the object read from it), or `None` for any other body."""
        try:
            if isinstance(body, dict):
                parsed = cls.model_validate(body)
            else:
                parsed = cls.model_validate_json(body)
        except ValidationError:
            return None
        if parsed.error != "busy" or not isinstance(parsed.queue, dict):
            return None
        return QueueState.of_frame(parsed.queue)


#: `Retry-After` as a number of seconds; its HTTP-date form is not read.
_SECONDS = re.compile(r"\d+(\.\d+)?")


def retry_after(value: str | None) -> float | None:
    """`Retry-After`'s seconds, or `None` when it is absent or not a number of seconds."""
    text = (value or "").strip()
    return float(text) if _SECONDS.fullmatch(text) else None


__all__ = [
    "QUEUED",
    "QUEUE_REASONS",
    "QUEUE_SUBPROTOCOL",
    "QUEUE_TIMEOUT",
    "BusyBody",
    "QueueState",
    "retry_after",
]
