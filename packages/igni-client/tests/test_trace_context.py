"""The caller's OpenTelemetry trace rides on the messages igni continues it from.

No method takes `traceparent`: igni-client fills it in from the current span,
when OpenTelemetry is installed and a span is current, so a traced program
and igni's own spans for its calls are one trace.
"""

from __future__ import annotations

import inspect
import json
import sys

import pytest
from opentelemetry.sdk.trace import TracerProvider

from igni_client.api import SessionApi
from igni_client.models import Command, HitlResponseBatch, RpcRequest, UserMessage
from igni_client.wire import TraceContext

TRACER = TracerProvider().get_tracer("test")


def test_outside_a_span_nothing_is_added() -> None:
    assert json.loads(RpcRequest(id="1", method="m").wire()) == {
        "type": "rpc_request",
        "id": "1",
        "method": "m",
    }


@pytest.mark.parametrize(
    "frame",
    [
        RpcRequest(id="1", method="get_status"),
        Command(id="2", text="/help"),
        UserMessage(id="3", text="hello"),
        HitlResponseBatch(id="4"),
    ],
)
def test_inside_a_span_each_traced_message_carries_it(frame: object) -> None:
    with TRACER.start_as_current_span("program") as span:
        sent = json.loads(frame.wire())  # type: ignore[attr-defined]
        context = span.get_span_context()

    flags = int(context.trace_flags)
    assert sent["traceparent"] == f"00-{context.trace_id:032x}-{context.span_id:016x}-{flags:02x}"


def test_a_traceparent_given_explicitly_is_kept() -> None:
    given = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
    with TRACER.start_as_current_span("program"):
        sent = json.loads(Command(id="1", text="/help", traceparent=given).wire())

    assert sent["traceparent"] == given


def test_without_opentelemetry_there_is_no_trace(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(sys.modules, "opentelemetry", None)

    assert TraceContext.current() == ""


def test_no_method_takes_it_and_command_keeps_its_positional_text() -> None:
    assert list(inspect.signature(SessionApi.command).parameters) == ["self", "text"]
    assert inspect.signature(SessionApi.command).parameters["text"].kind is (
        inspect.Parameter.POSITIONAL_OR_KEYWORD
    )
