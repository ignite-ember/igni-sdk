"""A cloud VM lost without being saved, as igni server tells its producer (service-identity §12.6).

`reason`, `oom` and `next_start` are kept as igni server sends them: a word
a newer Fleet adds arrives as it is, and never fails the list it came in.
`KILL_REASONS`, `OOM_VICTIMS` and `NEXT_STARTS` are the words known today.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict

KILL_REASONS = ("oom", "agent_restart", "agent_stop", "node_restart", "firecracker_exit")
"""Why Fleet lost a VM, as known today: out of memory; its node agent stopped without saving it; the agent was stopped before it could save it; the server restarted; the VM's own process exited."""
OOM_VICTIMS = ("node_agent", "vm", "vm_limit")
"""Out of memory only, as known today: the server ran out (`node_agent`, `vm`), or the VM hit its own limit (`vm_limit`)."""
NEXT_STARTS = ("snapshot", "clean_boot")
"""How a VM starts next, as known today: where it left off (nothing lost), or a clean boot (the workspace's files kept, running processes lost)."""
KillReason = str
"""One of `KILL_REASONS`, or a newer word kept as sent."""
NextStart = str
"""One of `NEXT_STARTS`, or a newer word kept as sent."""


class VmProducer(BaseModel):
    """Whose VM: a person, an app or a space, by id."""

    model_config = ConfigDict(use_attribute_docstrings=True)

    kind: Literal["person", "app", "space"]
    """`person`, `app` or `space`."""
    id: str
    """Its id in the organisation."""


class VmKilledEvent(BaseModel):
    """One time the VM was stopped without being saved."""

    model_config = ConfigDict(use_attribute_docstrings=True)

    event_id: str
    """Fleet's id of the event."""
    org_id: str
    """The organisation the VM is in."""
    producer: VmProducer
    """Whose VM it was."""
    incarnation: str | None = None
    """The producer's life the VM belonged to."""
    at: datetime
    """When it was stopped."""
    reason: KillReason
    """Why it was stopped: one of `KILL_REASONS`, or a newer word kept as sent."""
    oom: str | None = None
    """Out of memory only: `node_agent` or `vm` (the server ran out), `vm_limit` (the VM's own limit), or a newer word."""
    exit_code: int | None = None
    """The VM process's exit code, when it exited by itself."""
    signal: int | None = None
    """The signal that ended the VM process, when one did."""
    next_start: NextStart
    """How it starts again: one of `NEXT_STARTS`, or a newer word kept as sent."""
    processes_lost: bool
    """Whether its running processes and memory were lost."""
    summary: str
    """When and why it stopped, and what its next start keeps, in plain words."""
    recorded_at: datetime
    """When igni server recorded it."""
