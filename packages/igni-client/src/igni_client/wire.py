"""The bases every generated model in `igni_client.models` is built on.

* `Model` — something igni answers with. A field a newer igni adds is kept
  (`extra="allow"`), so an older client keeps working; it just sees less.
* `Args` — a method's arguments. A misspelt argument is refused here,
  before it is sent (`extra="forbid"`).
* `Event` — a message igni sends; `RunEvent` one about a run.
* `Frame` — a message a client sends; `Frame.wire()` is its bytes.

A message igni continues a trace from (`traceparent`: `user_message`,
`command`, `hitl_response_batch`, `rpc_request`) is sent carrying the
caller's current OpenTelemetry trace, when OpenTelemetry is installed
(`igni-client[otel]`) and a span is current: `TraceContext`. No method takes
it as an argument; it is the transport's, as `id` and `session_id` are.
"""

from __future__ import annotations

import json

from pydantic import BaseModel, ConfigDict


class Model(BaseModel):
    """Something igni answers with."""

    model_config = ConfigDict(extra="allow", protected_namespaces=(), use_attribute_docstrings=True)


class Args(BaseModel):
    """A method's arguments, as igni reads them."""

    model_config = ConfigDict(
        extra="forbid", protected_namespaces=(), use_attribute_docstrings=True
    )


class Event(Model):
    """One message from igni.

    `id` is the request it answers (empty for a broadcast), `session_id`
    the session it is about (empty for one about none), `event_seq` its
    place in its stream.
    """

    type: str
    id: str = ""
    session_id: str = ""
    event_seq: int = 0


class RunEvent(Event):
    """A message about one run. `parent_run_id` is set for a sub-agent's."""

    run_id: str = ""
    parent_run_id: str = ""


class Frame(BaseModel):
    """One message to igni."""

    model_config = ConfigDict(
        extra="forbid", frozen=True, protected_namespaces=(), use_attribute_docstrings=True
    )

    type: str
    id: str = ""
    session_id: str = ""
    event_seq: int = 0

    def wire(self) -> str:
        """The frame as igni reads it: its `type` and every field given a value."""
        return to_wire(self)


class TraceContext:
    """The caller's current OpenTelemetry trace, as W3C Trace Context writes it."""

    FIELD = "traceparent"
    """The field a message carries it in."""

    @classmethod
    def current(cls) -> str:
        """The current span's `traceparent`, through the process's propagators; empty
        without OpenTelemetry or without a current span."""
        try:
            from opentelemetry import propagate
        except ImportError:
            return ""
        carrier: dict[str, str] = {}
        propagate.inject(carrier)
        return carrier.get(cls.FIELD, "")


def to_wire(message: BaseModel) -> str:
    """`message` as JSON: its `type` and the fields it was given, by their wire names.

    A field left at its default is left out, so igni applies its own default
    — the contract's. A message that can carry a `traceparent` and was not
    given one carries the current trace (`TraceContext`), when there is one.
    A value JSON cannot hold raises.
    """
    fields = message.model_dump(mode="json", by_alias=True, exclude_unset=True)
    field = TraceContext.FIELD
    if field in type(message).model_fields and field not in fields:
        trace = TraceContext.current()
        if trace:
            fields[field] = trace
    try:
        return json.dumps({"type": getattr(message, "type", ""), **fields}, allow_nan=False)
    except ValueError as error:
        raise ValueError(
            f"not valid JSON: a NaN or infinite number cannot be sent ({error})"
        ) from error


__all__ = ["Args", "Event", "Frame", "Model", "RunEvent", "TraceContext", "to_wire"]
