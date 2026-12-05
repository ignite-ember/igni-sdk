"""The process's telemetry: built only for a named collector, one trace from igni to the service."""

from __future__ import annotations

import contextlib
import logging
import os
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

import httpx
import mcp.shared._otel as mcp_otel
import pytest
from opentelemetry import trace
from opentelemetry.sdk._logs.export import InMemoryLogRecordExporter
from opentelemetry.sdk.metrics.export import HistogramDataPoint, InMemoryMetricReader
from opentelemetry.sdk.trace import ReadableSpan
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from opentelemetry.trace import NonRecordingSpan, SpanContext, SpanKind, StatusCode, TraceFlags
from opentelemetry.util._once import Once
from websockets.asyncio.server import ServerConnection, serve

from igni_extension import IgniExtension, ToolHints
from igni_extension.telemetry import ExtensionTelemetry, TelemetrySinks
from igni_extension.telemetry_environment import OtlpEnvironment
from igni_extension.telemetry_start import TelemetryStart, TracedHostLink
from igni_extension.testing import FakeHost, FakeHostTokenEndpoint, HostHarness

TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736"
PARENT_ID = "00f067aa0ba902b7"
COLLECTOR = {"OTEL_EXPORTER_OTLP_ENDPOINT": "http://collector.acme.internal:4318"}
READS = ToolHints(read_only=True, destructive=False, idempotent=True, open_world=False)


class Sinks:
    """A test's memory for each signal."""

    def __init__(self) -> None:
        self.spans = InMemorySpanExporter()
        self.metrics = InMemoryMetricReader()
        self.logs = InMemoryLogRecordExporter()  # type: ignore[no-untyped-call]

    def sinks(self) -> TelemetrySinks:
        return TelemetrySinks(traces=self.spans, metrics=self.metrics, logs=self.logs)


class Service:
    """The extension's service, remembering the headers of every request."""

    def __init__(self) -> None:
        self.headers: list[httpx.Headers] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.headers.append(request.headers)
        return httpx.Response(200, json={"ticket": "T-1"})


@pytest.fixture
def sinks() -> Sinks:
    return Sinks()


def forget_the_process_provider() -> None:
    """OpenTelemetry's process-wide tracer provider unset, as in a new process.

    It can be set once per process, and `mcp`'s tracer keeps the first one
    it finds; each test here installs its own, as a process igni starts does.
    """
    trace._TRACER_PROVIDER_SET_ONCE = Once()
    trace._TRACER_PROVIDER = None
    mcp_otel._tracer = trace.get_tracer("mcp-python-sdk")


@pytest.fixture
def telemetry(sinks: Sinks) -> Iterator[ExtensionTelemetry]:
    forget_the_process_provider()
    made = ExtensionTelemetry(
        sinks.sinks(),
        extension_id="acme.tickets",
        environment=OtlpEnvironment.read(
            {"OTEL_RESOURCE_ATTRIBUTES": "service.version=2.1.0,deployment.environment=prod"}
        ),
        install_globally=True,
    )
    yield made
    made.shutdown()
    forget_the_process_provider()


@pytest.fixture
def service() -> Service:
    return Service()


@pytest.fixture
def ext(telemetry: ExtensionTelemetry, service: Service) -> IgniExtension:
    tokens = FakeHostTokenEndpoint()
    ext = IgniExtension(
        "acme.tickets",
        environ=tokens.environment(),
        token_transport=tokens.transport,
        service_transport=httpx.MockTransport(service.handle),
        telemetry=telemetry,
    )

    @ext.tool(hints=READS)
    async def lookup(ticket: str) -> str:
        response = await ext.service.get(f"/v1/tickets/{ticket}?token=abc")
        return str(response.json()["ticket"])

    @ext.tool(hints=READS)
    def explode(secret_text: str) -> str:
        raise ValueError(f"could not read {secret_text}")

    return ext


def spans(sinks: Sinks, telemetry: ExtensionTelemetry) -> list[ReadableSpan]:
    telemetry.force_flush()
    return list(sinks.spans.get_finished_spans())


@contextlib.contextmanager
def igni_tool_span() -> Iterator[None]:
    """igni's side of a tool call: its span is current, as Agno's tool span is in igni."""
    context = SpanContext(
        int(TRACE_ID, 16), int(PARENT_ID, 16), is_remote=False, trace_flags=TraceFlags(1)
    )
    with trace.use_span(NonRecordingSpan(context)):
        yield


# ── Off ─────────────────────────────────────────────────────────────


def test_without_a_collector_the_process_builds_no_telemetry() -> None:
    ext = IgniExtension("acme.tickets", environ={})

    assert ext.telemetry is None
    assert not isinstance(ext.host._link, TracedHostLink)


def test_without_a_collector_the_sdk_is_never_imported(tmp_path: Path) -> None:
    script = tmp_path / "off.py"
    script.write_text(
        "import sys\n"
        "from igni_extension import IgniExtension, ToolHints\n"
        "ext = IgniExtension('acme.tickets')\n"
        "assert ext.telemetry is None\n"
        "print(sorted(m for m in sys.modules if m.startswith('opentelemetry.sdk')))\n",
        encoding="utf-8",
    )
    env = {k: v for k, v in os.environ.items() if not k.startswith("OTEL_")}
    out = subprocess.run(
        [sys.executable, str(script)], capture_output=True, text=True, env=env, check=True
    )

    assert out.stdout.strip() == "[]"


def test_a_collector_without_the_extra_says_so_and_exports_nothing(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setitem(sys.modules, "igni_extension.telemetry", None)

    with caplog.at_level(logging.WARNING, logger="igni_extension"):
        made = TelemetryStart.for_extension("acme.tickets", COLLECTOR)

    assert made is None
    assert [r.getMessage() for r in caplog.records] == [TelemetryStart.MISSING_EXTRA]


def test_log_lines_are_exported_only_when_the_organisation_allows_content() -> None:
    plain = TelemetrySinks.otlp(OtlpEnvironment.read(COLLECTOR))
    allowed = TelemetrySinks.otlp(
        OtlpEnvironment.read({**COLLECTOR, "IGNI_OTEL_CAPTURE_CONTENT": "true"})
    )
    try:
        assert plain.traces is not None and plain.metrics is not None
        assert plain.logs is None
        assert allowed.logs is not None
    finally:
        for made in (plain, allowed):
            for sink in (made.traces, made.metrics, made.logs):
                if sink is not None:
                    sink.shutdown()


# ── On ──────────────────────────────────────────────────────────────


def test_a_named_collector_builds_the_telemetry_named_for_the_extension() -> None:
    made = TelemetryStart.for_extension(
        "acme.tickets", {**COLLECTOR, "OTEL_RESOURCE_ATTRIBUTES": "service.version=2.1.0"}
    )

    assert made is not None
    try:
        attributes = made.resource.attributes
        assert attributes["service.name"] == "acme.tickets"
        assert attributes["igni.extension.id"] == "acme.tickets"
        assert attributes["service.version"] == "2.1.0"
        assert made.logger_provider is None
    finally:
        made.shutdown()


async def test_a_tool_call_continues_igni_trace_and_carries_it_to_the_service(
    ext: IgniExtension, sinks: Sinks, telemetry: ExtensionTelemetry, service: Service
) -> None:
    async with HostHarness(ext) as harness:
        with igni_tool_span():
            # As igni's MCP client does: `mcp` writes the current span's
            # `traceparent` into the request's `_meta` (SEP-414).
            result = await harness.call("lookup", {"ticket": "T-1"})

    assert result.is_error is False
    finished = spans(sinks, telemetry)
    tool = next(s for s in finished if s.name == "tools/call lookup")
    sent = next(s for s in finished if s.name == "MCP send tools/call lookup")
    assert tool.kind is SpanKind.SERVER
    assert format(tool.context.trace_id, "032x") == TRACE_ID
    assert tool.parent is not None and tool.parent.is_remote
    assert tool.parent.span_id == sent.context.span_id
    assert sent.parent is not None and format(sent.parent.span_id, "016x") == PARENT_ID
    attributes = dict(tool.attributes or {})
    assert attributes["gen_ai.tool.name"] == "lookup"
    assert attributes["mcp.method.name"] == "tools/call"
    assert "T-1" not in tool.to_json()
    client = next(s for s in finished if s.name == "GET")
    assert client.parent is not None and client.parent.span_id == tool.context.span_id
    assert "abc" not in repr(dict(client.attributes or {}))
    assert TRACE_ID in service.headers[-1]["traceparent"]
    resource = tool.resource.attributes
    assert resource["service.name"] == "acme.tickets"
    assert resource["service.version"] == "2.1.0"
    assert resource["deployment.environment"] == "prod"


async def test_a_failed_tool_is_its_exceptions_type_and_never_its_words(
    ext: IgniExtension, sinks: Sinks, telemetry: ExtensionTelemetry
) -> None:
    async with HostHarness(ext) as harness:
        result = await harness.call("explode", {"secret_text": "the contract's clause 7"})

    assert result.is_error is True
    tool = next(s for s in spans(sinks, telemetry) if s.name == "tools/call explode")
    assert tool.status.status_code is StatusCode.ERROR
    assert tool.status.description is None
    assert dict(tool.attributes or {})["error.type"] == "tool_error"
    assert "clause 7" not in repr([s.to_json() for s in spans(sinks, telemetry)])


async def test_tool_calls_are_timed_by_tool_and_outcome(
    ext: IgniExtension, sinks: Sinks, telemetry: ExtensionTelemetry
) -> None:
    async with HostHarness(ext) as harness:
        await harness.call("lookup", {"ticket": "T-1"})
        await harness.call("explode", {"secret_text": "x"})

    data = sinks.metrics.get_metrics_data()
    assert data is not None
    histogram = next(
        m
        for r in data.resource_metrics
        for s in r.scope_metrics
        for m in s.metrics
        if m.name == ExtensionTelemetry.TOOL_DURATION
    )
    outcomes = {
        (
            dict(p.attributes or {}).get("gen_ai.tool.name"),
            dict(p.attributes or {}).get("error.type"),
        )
        for p in histogram.data.data_points
    }
    assert outcomes == {("lookup", None), ("explode", "ValueError")}
    assert histogram.unit == "s"


async def test_both_durations_are_bucketed_in_seconds(
    ext: IgniExtension, sinks: Sinks, telemetry: ExtensionTelemetry
) -> None:
    async with HostHarness(ext) as harness:
        await harness.call("lookup", {"ticket": "T-1"})

    data = sinks.metrics.get_metrics_data()
    assert data is not None
    bounds = {
        m.name: tuple(p.explicit_bounds)
        for r in data.resource_metrics
        for s in r.scope_metrics
        for m in s.metrics
        if m.name in (ExtensionTelemetry.TOOL_DURATION, ExtensionTelemetry.HOST_DURATION)
        for p in m.data.data_points
        if isinstance(p, HistogramDataPoint)
    }
    assert ExtensionTelemetry.TOOL_DURATION in bounds
    for name, edges in bounds.items():
        assert edges == ExtensionTelemetry.DURATION_BUCKETS, name
        assert sum(0 < e < 1 for e in edges) >= 5, f"{name} has no sub-second buckets"


async def test_every_request_on_the_object_model_is_a_span_without_its_values(
    host: FakeHost, sinks: Sinks, telemetry: ExtensionTelemetry
) -> None:
    ext = IgniExtension("acme.tickets", environ=host.environment(), telemetry=telemetry)

    await ext.host.chat.post("Two issues in auth.py.")
    assert await ext.host.chat.processing is False
    await ext.aclose()

    finished = [s for s in spans(sinks, telemetry) if s.name.startswith("host ")]
    assert [(s.name, s.kind) for s in finished] == [
        ("host call chat.post", SpanKind.CLIENT),
        ("host get chat.processing", SpanKind.CLIENT),
    ]
    assert dict(finished[0].attributes or {}) == {
        "igni.host.op": "call",
        "igni.host.path": "chat.post",
    }
    assert "auth.py" not in finished[0].to_json()


async def test_a_refused_host_request_is_its_errors_type(
    host: FakeHost, sinks: Sinks, telemetry: ExtensionTelemetry
) -> None:
    ext = IgniExtension("acme.tickets", environ=host.environment(), telemetry=telemetry)

    with pytest.raises(Exception):  # noqa: B017 — the host's own refusal type
        await ext.host.mcp.servers.get()
    await ext.aclose()

    refused = next(s for s in spans(sinks, telemetry) if s.name == "host get mcp.servers")
    assert dict(refused.attributes or {})["error.type"] == "HostError"
    assert "not granted" not in refused.to_json()


async def test_a_websocket_to_the_service_carries_the_trace(
    telemetry: ExtensionTelemetry, sinks: Sinks
) -> None:
    seen: list[str] = []

    async def room(socket: ServerConnection) -> None:
        assert socket.request is not None
        seen.append(socket.request.headers.get("traceparent", ""))
        await socket.close()

    tokens = FakeHostTokenEndpoint()
    async with serve(room, "127.0.0.1", 0) as server:
        port = next(iter(server.sockets)).getsockname()[1]
        ext = IgniExtension(
            "acme.tickets",
            environ=tokens.environment(IGNI_SERVICE_URL=f"http://127.0.0.1:{port}"),
            token_transport=tokens.transport,
            telemetry=telemetry,
        )
        assert telemetry.tracer_provider is not None
        tracer = telemetry.tracer_provider.get_tracer("t")
        with tracer.start_as_current_span("sync") as span:
            async with ext.service.websocket("/v1/rooms/r") as socket:
                await socket.wait_closed()
            trace_id = format(span.get_span_context().trace_id, "032x")
        await ext.aclose()

    assert len(seen) == 1 and trace_id in seen[0]


def test_a_real_collector_receives_a_tool_calls_span(tmp_path: Path) -> None:
    """The whole way: the standard variables, OTLP over HTTP, a collector that decodes it."""
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import (
        ExportTraceServiceRequest,
    )

    received: list[tuple[str, bytes]] = []

    class Collector(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802 — http.server's spelling
            received.append((self.path, self.rfile.read(int(self.headers["Content-Length"]))))
            self.send_response(200)
            self.end_headers()

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Collector)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    script = tmp_path / "on.py"
    script.write_text(
        "import anyio\n"
        "from igni_extension import IgniExtension, ToolHints\n"
        "from igni_extension.testing import HostHarness\n"
        "ext = IgniExtension('acme.tickets')\n"
        "H = ToolHints(read_only=True, destructive=False, idempotent=True, open_world=False)\n"
        "@ext.tool(hints=H)\n"
        "def count(text: str) -> int:\n"
        "    return len(text.split())\n"
        "async def main() -> None:\n"
        "    async with HostHarness(ext) as h:\n"
        "        await h.call('count', {'text': 'a b'})\n"
        "    await ext.aclose()\n"
        "anyio.run(main)\n",
        encoding="utf-8",
    )
    env = {k: v for k, v in os.environ.items() if not k.startswith("OTEL_")}
    env.update(
        OTEL_EXPORTER_OTLP_ENDPOINT=f"http://127.0.0.1:{server.server_port}",
        NO_PROXY="127.0.0.1,localhost",
        no_proxy="127.0.0.1,localhost",
    )
    try:
        subprocess.run([sys.executable, str(script)], env=env, check=True, timeout=60)
    finally:
        server.shutdown()

    assert {path for path, _ in received} == {"/v1/traces", "/v1/metrics"}
    request = ExportTraceServiceRequest()
    request.ParseFromString(next(body for path, body in received if path == "/v1/traces"))
    resource = {a.key: a.value.string_value for a in request.resource_spans[0].resource.attributes}
    assert resource["service.name"] == "acme.tickets"
    names = [s.name for rs in request.resource_spans for ss in rs.scope_spans for s in ss.spans]
    assert "tools/call count" in names


def test_an_exception_on_any_span_keeps_its_type_and_loses_its_words(
    sinks: Sinks, telemetry: ExtensionTelemetry
) -> None:
    tracer = trace.get_tracer("acme.tickets")
    with tracer.start_as_current_span("index") as span:
        span.record_exception(ValueError("clause 7 of the contract is unreadable"))
        span.set_status(StatusCode.ERROR, "clause 7 of the contract is unreadable")

    exported = next(s for s in spans(sinks, telemetry) if s.name == "index")
    assert exported.events[0].attributes is not None
    assert dict(exported.events[0].attributes) == {"exception.type": "ValueError"}
    assert exported.status.status_code is StatusCode.ERROR
    assert exported.status.description is None
