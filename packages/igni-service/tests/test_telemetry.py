"""A service's telemetry: built only for a named collector, scrubbed, one trace with its callers."""

from __future__ import annotations

import logging
import os
import subprocess
import sys
from collections.abc import AsyncIterator, Iterator
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from opentelemetry.sdk._logs.export import InMemoryLogRecordExporter
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
from opentelemetry.sdk.trace import ReadableSpan
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from opentelemetry.trace import SpanKind, Status, StatusCode

from igni_service import IgniService, MemoryKeyStore
from igni_service.bundle.archive import BundleArchive
from igni_service.logs import LOGGER, ServiceLogs
from igni_service.telemetry import ServiceTelemetry, TelemetryLogHandler, TelemetrySinks
from igni_service.telemetry_environment import OtlpEnvironment
from igni_service.telemetry_start import TelemetryStart
from igni_service.testing import FakeIgni, SettingsOverrides

TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736"
PARENT_ID = "00f067aa0ba902b7"
TRACEPARENT = f"00-{TRACE_ID}-{PARENT_ID}-01"
JWT = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1LWFkYSJ9.c2lnbmF0dXJl"
COLLECTOR = {"OTEL_EXPORTER_OTLP_ENDPOINT": "http://collector.acme.internal:4318"}


class Sinks:
    """A test's memory for each signal."""

    def __init__(self) -> None:
        self.spans = InMemorySpanExporter()
        self.metrics = InMemoryMetricReader()
        self.logs = InMemoryLogRecordExporter()  # type: ignore[no-untyped-call]

    def sinks(self) -> TelemetrySinks:
        return TelemetrySinks(traces=self.spans, metrics=self.metrics, logs=self.logs)


class SeenHeaders:
    """igni server's transport, remembering the headers of every request it answers."""

    def __init__(self, fake: FakeIgni) -> None:
        self.fake = fake
        self.headers: list[httpx.Headers] = []

    def transport(self) -> httpx.MockTransport:
        def answer(request: httpx.Request) -> httpx.Response:
            self.headers.append(request.headers)
            return self.fake.router.handle(request)

        return httpx.MockTransport(answer)


@pytest.fixture
def sinks() -> Sinks:
    return Sinks()


@pytest.fixture
def seen(fake: FakeIgni) -> SeenHeaders:
    return SeenHeaders(fake)


@pytest.fixture
def telemetry(sinks: Sinks) -> Iterator[ServiceTelemetry]:
    made = ServiceTelemetry(
        sinks.sinks(),
        service_name="acme-service",
        service_version="1.4.0",
        extension_id="acme.tickets",
        environment=OtlpEnvironment.read({}),
    )
    yield made
    made.shutdown()


@pytest.fixture
def traced(fake: FakeIgni, seen: SeenHeaders, telemetry: ServiceTelemetry) -> IgniService:
    return IgniService(
        fake.settings(),
        key_store=MemoryKeyStore(),
        http=httpx.AsyncClient(transport=seen.transport()),
        telemetry=telemetry,
    )


@pytest.fixture
async def client(traced: IgniService) -> AsyncIterator[httpx.AsyncClient]:
    app = FastAPI()
    traced.install(app)

    @app.get("/issuer")
    async def issuer() -> str:
        logging.getLogger("acme.tickets").warning("looked up igni with %s", f"Bearer {JWT}")
        return await traced.connection.server.issuer()

    @app.get("/callback")
    async def callback(code: str = "") -> str:
        return "ok"

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://service.test"
    ) as http:
        yield http


def spans(sinks: Sinks, telemetry: ServiceTelemetry) -> list[ReadableSpan]:
    telemetry.force_flush()
    return list(sinks.spans.get_finished_spans())


# ── The environment ─────────────────────────────────────────────────


def test_with_no_endpoint_nothing_is_exported() -> None:
    env = OtlpEnvironment.read({"OTEL_SERVICE_NAME": "acme", "OTEL_EXPORTER_OTLP_PROTOCOL": "grpc"})

    assert env.enabled is False
    assert env.targets == ()


def test_the_general_endpoint_exports_every_signal_over_http() -> None:
    env = OtlpEnvironment.read(COLLECTOR)

    assert [(t.signal.value, t.protocol.value) for t in env.targets] == [
        ("traces", "http/protobuf"),
        ("metrics", "http/protobuf"),
        ("logs", "http/protobuf"),
    ]


def test_a_signals_own_endpoint_and_protocol_win_and_none_turns_one_off() -> None:
    env = OtlpEnvironment.read(
        {
            "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT": "http://tempo.acme.internal:4317",
            "OTEL_EXPORTER_OTLP_TRACES_PROTOCOL": "grpc",
            "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT": "http://loki.acme.internal:4318/v1/logs",
            "OTEL_LOGS_EXPORTER": "none",
        }
    )

    assert [(t.signal.value, t.endpoint, t.protocol.value) for t in env.targets] == [
        ("traces", "http://tempo.acme.internal:4317", "grpc")
    ]


def test_the_sdk_disabled_switch_wins_over_an_endpoint() -> None:
    assert OtlpEnvironment.read({**COLLECTOR, "OTEL_SDK_DISABLED": "true"}).enabled is False


def test_a_protocol_this_service_cannot_send_is_refused_with_a_reason() -> None:
    env = OtlpEnvironment.read({**COLLECTOR, "OTEL_EXPORTER_OTLP_PROTOCOL": "http/json"})

    assert env.enabled is False
    assert len(env.refused) == 3 and "http/json" in env.refused[0]


def test_the_service_name_and_version_come_from_the_standard_variables() -> None:
    env = OtlpEnvironment.read(
        {"OTEL_RESOURCE_ATTRIBUTES": "service.name=from-attrs,service.version=9.9.9"}
    )
    assert (env.service_name, env.service_version) == ("from-attrs", "9.9.9")
    assert (
        OtlpEnvironment.read(
            {"OTEL_SERVICE_NAME": "named", "OTEL_RESOURCE_ATTRIBUTES": "service.name=x"}
        ).service_name
        == "named"
    )


# ── Off ─────────────────────────────────────────────────────────────


def test_without_a_collector_the_service_builds_no_telemetry(fake: FakeIgni) -> None:
    service = fake.service()

    assert service.telemetry is None


async def test_without_a_collector_the_app_is_not_instrumented(fake: FakeIgni) -> None:
    service = fake.service()
    app = FastAPI()
    service.install(app)

    assert getattr(app, "_is_instrumented_by_opentelemetry", False) is False


def test_without_a_collector_the_sdk_is_never_imported(tmp_path: Path) -> None:

    script = tmp_path / "off.py"
    script.write_text(
        "import sys\n"
        "from igni_service import IgniService, IgniSettings, MemoryKeyStore\n"
        "s = IgniService(IgniSettings(igni_server_url='http://igni.test', "
        "public_base_url='https://svc.test', service_name='svc'), key_store=MemoryKeyStore())\n"
        "from fastapi import FastAPI\n"
        "s.install(FastAPI())\n"
        "assert s.telemetry is None\n"
        "print(sorted(m for m in sys.modules if m.startswith('opentelemetry.sdk')))\n",
        encoding="utf-8",
    )
    env = {k: v for k, v in os.environ.items() if not k.startswith("OTEL_")}
    out = subprocess.run(
        [sys.executable, str(script)], capture_output=True, text=True, env=env, check=True
    )

    assert out.stdout.strip() == "[]"


def test_a_collector_without_the_extra_says_so_once_and_exports_nothing(
    fake: FakeIgni, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setitem(sys.modules, "igni_service.telemetry", None)

    with caplog.at_level(logging.WARNING, logger=LOGGER):
        made = TelemetryStart.for_service(fake.settings(), COLLECTOR)

    assert made is None
    assert [r.getMessage() for r in caplog.records] == [TelemetryStart.MISSING_EXTRA]


# ── On ──────────────────────────────────────────────────────────────


def test_a_named_collector_builds_every_signal_named_for_the_extension_it_ships(
    fake: FakeIgni, tmp_path: Path
) -> None:
    staging = tmp_path / "staging"
    staging.mkdir()
    (staging / "manifest.json").write_text('{"id": "acme.tickets", "version": "2.1.0"}')
    bundle = tmp_path / "acme.igni-bundle"
    BundleArchive.write(staging, bundle)

    made = TelemetryStart.for_service(
        fake.settings(SettingsOverrides(extension_bundle_path=str(bundle))), COLLECTOR
    )

    assert made is not None
    try:
        assert made.tracer_provider and made.meter_provider and made.logger_provider
        attributes = made.resource.attributes
        assert attributes["service.name"] == "acme.tickets"
        assert attributes["service.version"] == "2.1.0"
        assert attributes["igni.extension.id"] == "acme.tickets"
    finally:
        made.shutdown()


def test_without_a_bundle_the_service_is_named_by_service_name(fake: FakeIgni) -> None:
    made = TelemetryStart.for_service(fake.settings(), COLLECTOR)

    assert made is not None
    try:
        assert made.resource.attributes["service.name"] == fake.settings().service_name
        assert "service.version" not in made.resource.attributes
    finally:
        made.shutdown()


def test_otel_service_name_overrides_the_extension_id() -> None:
    made = ServiceTelemetry(
        TelemetrySinks(),
        service_name="acme.tickets",
        environment=OtlpEnvironment.read({"OTEL_SERVICE_NAME": "tickets-eu"}),
    )

    assert made.resource.attributes["service.name"] == "tickets-eu"


async def test_a_request_continues_its_callers_trace_and_carries_it_on_to_igni(
    client: httpx.AsyncClient, sinks: Sinks, telemetry: ServiceTelemetry, seen: SeenHeaders
) -> None:
    response = await client.get("/issuer", headers={"traceparent": TRACEPARENT})

    assert response.status_code == 200
    finished = spans(sinks, telemetry)
    server = next(s for s in finished if s.kind is SpanKind.SERVER)
    assert server.name == "GET /issuer"
    assert format(server.context.trace_id, "032x") == TRACE_ID
    assert server.parent is not None and format(server.parent.span_id, "016x") == PARENT_ID
    outgoing = [s for s in finished if s.kind is SpanKind.CLIENT]
    assert outgoing and all(
        s.parent and s.parent.span_id == server.context.span_id for s in outgoing
    )
    assert seen.headers and all(TRACE_ID in h["traceparent"] for h in seen.headers)
    attributes = server.resource.attributes
    assert attributes["service.name"] == "acme-service"
    assert attributes["service.version"] == "1.4.0"
    assert attributes["igni.extension.id"] == "acme.tickets"


async def test_requests_are_counted_and_timed(
    client: httpx.AsyncClient, telemetry: ServiceTelemetry, sinks: Sinks
) -> None:
    await client.get("/callback")
    await client.get("/nowhere")

    data = sinks.metrics.get_metrics_data()
    assert data is not None
    names = {
        metric.name: metric
        for resource in data.resource_metrics
        for scope in resource.scope_metrics
        for metric in scope.metrics
    }
    duration = names["http.server.duration"]
    points = duration.data.data_points
    statuses = {dict(point.attributes or {}).get("http.status_code") for point in points}
    assert statuses == {200, 404}
    assert sum(int(getattr(point, "count", 0)) for point in points) == 2


async def test_a_log_line_is_exported_in_its_request_trace_without_the_token(
    client: httpx.AsyncClient, telemetry: ServiceTelemetry, sinks: Sinks
) -> None:
    logging.getLogger("acme.tickets").setLevel(logging.INFO)
    await client.get("/issuer", headers={"traceparent": TRACEPARENT})
    telemetry.force_flush()

    lines = [
        r.log_record
        for r in sinks.logs.get_finished_logs()
        if r.log_record.body and "looked up igni" in str(r.log_record.body)
    ]
    assert len(lines) == 1
    assert lines[0].body == "looked up igni with Bearer [redacted]"
    assert format(lines[0].trace_id or 0, "032x") == TRACE_ID
    assert lines[0].severity_text == "WARN"


async def test_a_query_string_never_reaches_the_collector(
    client: httpx.AsyncClient, telemetry: ServiceTelemetry, sinks: Sinks
) -> None:
    await client.get("/callback?code=secret-oauth-code&state=xyz")

    exported = repr([dict(s.attributes or {}) for s in spans(sinks, telemetry)])
    assert "secret-oauth-code" not in exported and "xyz" not in exported
    assert "/callback" in exported


def test_shutting_down_takes_the_log_handler_off_the_root(sinks: Sinks) -> None:
    made = ServiceTelemetry(sinks.sinks(), service_name="s", environment=OtlpEnvironment.read({}))
    assert any(isinstance(h, TelemetryLogHandler) for h in logging.getLogger().handlers)

    made.shutdown()

    assert not any(isinstance(h, TelemetryLogHandler) for h in logging.getLogger().handlers)


def test_the_telemetry_handler_does_not_hide_the_sdks_own_lines(sinks: Sinks) -> None:
    root = logging.getLogger()
    logger = logging.getLogger(LOGGER)
    saved = (root.handlers[:], logger.handlers[:], logger.level)
    root.handlers[:] = []
    logger.handlers[:] = []
    made = ServiceTelemetry(sinks.sinks(), service_name="s", environment=OtlpEnvironment.read({}))
    try:
        assert ServiceLogs.make_visible() is True
    finally:
        made.shutdown()
        root.handlers[:] = saved[0]
        logger.handlers[:] = saved[1]
        logger.setLevel(saved[2])


# ── The exporters ───────────────────────────────────────────────────


def test_grpc_builds_the_grpc_exporters() -> None:
    from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter

    made = TelemetrySinks.otlp(
        OtlpEnvironment.read({**COLLECTOR, "OTEL_EXPORTER_OTLP_PROTOCOL": "grpc"})
    )
    try:
        assert isinstance(made.traces, OTLPSpanExporter)
        assert made.metrics is not None and made.logs is not None
    finally:
        for sink in (made.traces, made.metrics, made.logs):
            if sink is not None:
                sink.shutdown()


def test_grpc_without_its_exporter_says_so_and_exports_nothing(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:

    for name in (
        "opentelemetry.exporter.otlp.proto.grpc.trace_exporter",
        "opentelemetry.exporter.otlp.proto.grpc.metric_exporter",
        "opentelemetry.exporter.otlp.proto.grpc._log_exporter",
    ):
        monkeypatch.setitem(sys.modules, name, None)

    with caplog.at_level(logging.WARNING, logger=LOGGER):
        made = ServiceTelemetry.from_environment(
            service_name="s",
            environment=OtlpEnvironment.read({**COLLECTOR, "OTEL_EXPORTER_OTLP_PROTOCOL": "grpc"}),
        )

    assert made is None
    assert len(caplog.records) == 3
    assert "opentelemetry-exporter-otlp-proto-grpc" in caplog.records[0].getMessage()


def test_a_real_collector_receives_every_signal_from_a_service_named_by_the_environment(
    tmp_path: Path,
) -> None:
    """The whole way: the standard variables, OTLP over HTTP, a collector that decodes it."""
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import (
        ExportTraceServiceRequest,
    )

    received: list[tuple[str, bytes]] = []

    class Collector(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802 — http.server's spelling
            body = self.rfile.read(int(self.headers["Content-Length"]))
            received.append((self.path, body))
            self.send_response(200)
            self.send_header("Content-Type", "application/x-protobuf")
            self.end_headers()

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Collector)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    script = tmp_path / "on.py"
    script.write_text(
        "import asyncio, logging, httpx\n"
        "from fastapi import FastAPI\n"
        "from igni_service import IgniService, IgniSettings, MemoryKeyStore\n"
        "s = IgniService(IgniSettings(igni_server_url='http://igni.test', "
        "public_base_url='https://svc.test', service_name='svc'), key_store=MemoryKeyStore())\n"
        "app = FastAPI()\n"
        "s.install(app)\n"
        "@app.get('/ping')\n"
        "async def ping() -> str:\n"
        "    logging.getLogger('svc').warning('pinged')\n"
        "    return 'pong'\n"
        "async def main() -> None:\n"
        "    t = httpx.ASGITransport(app=app)\n"
        "    async with httpx.AsyncClient(transport=t, base_url='http://svc.test') as c:\n"
        "        assert (await c.get('/ping')).status_code == 200\n"
        "    await s.aclose()\n"
        "asyncio.run(main())\n",
        encoding="utf-8",
    )
    env = {k: v for k, v in os.environ.items() if not k.startswith("OTEL_")}
    env.update(
        OTEL_EXPORTER_OTLP_ENDPOINT=f"http://127.0.0.1:{server.server_port}",
        OTEL_SERVICE_NAME="acme-tickets",
        NO_PROXY="127.0.0.1,localhost",
        no_proxy="127.0.0.1,localhost",
    )
    try:
        subprocess.run([sys.executable, str(script)], env=env, check=True, timeout=60)
    finally:
        server.shutdown()

    paths = {path for path, _ in received}
    assert paths == {"/v1/traces", "/v1/metrics", "/v1/logs"}
    request = ExportTraceServiceRequest()
    request.ParseFromString(next(body for path, body in received if path == "/v1/traces"))
    resource = {a.key: a.value.string_value for a in request.resource_spans[0].resource.attributes}
    assert resource["service.name"] == "acme-tickets"
    names = [s.name for rs in request.resource_spans for ss in rs.scope_spans for s in ss.spans]
    assert "GET /ping" in names


# ── Scrubbing ───────────────────────────────────────────────────────


def test_a_url_loses_its_query_its_fragment_and_its_credentials() -> None:
    from igni_service.telemetry_scrub import Redactor

    assert (
        Redactor.url("https://ada:pw@igni.acme.internal:8443/oauth/token?code=abc#frag")
        == "https://igni.acme.internal:8443/oauth/token"
    )
    assert Redactor.url("/callback?code=abc") == "/callback"


def test_a_credential_header_is_replaced_whole_and_an_ordinary_one_kept() -> None:
    from igni_service.telemetry_scrub import REDACTED, Redactor

    kept = Redactor.attributes(
        {
            "http.request.header.authorization": ("Bearer abc",),
            "http.request.header.x_igni_host_secret": ("s3cret",),
            "http.request.header.accept": ("application/json",),
            "url.query": "code=abc",
            "http.route": "/things/{thing_id}",
        }
    )

    assert kept == {
        "http.request.header.authorization": (REDACTED,),
        "http.request.header.x_igni_host_secret": (REDACTED,),
        "http.request.header.accept": ("application/json",),
        "http.route": "/things/{thing_id}",
    }


def test_text_loses_tokens_keys_and_secret_parameters_and_keeps_the_rest() -> None:
    from igni_service.telemetry_scrub import Redactor

    key = "-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----"
    text = f"refused {JWT}; Authorization: Bearer abc.def; key {key}; /cb?state=s1&page=2"

    assert Redactor.text(text) == (
        "refused [redacted]; Authorization: Bearer [redacted]; key [redacted]; "
        "/cb?state=[redacted]&page=2"
    )


def test_an_exception_event_and_the_status_lose_their_tokens(
    sinks: Sinks, telemetry: ServiceTelemetry
) -> None:
    assert telemetry.tracer_provider is not None
    tracer = telemetry.tracer_provider.get_tracer("t")
    with tracer.start_as_current_span("igni.call") as span:
        span.record_exception(ValueError(f"igni refused {JWT}"))
        span.set_status(Status(StatusCode.ERROR, f"refused {JWT}"))

    exported = spans(sinks, telemetry)[0]
    assert JWT not in repr(exported.to_json())
    assert exported.events[0].attributes is not None
    assert exported.events[0].attributes["exception.type"] == "ValueError"
    assert exported.status.description == "refused [redacted]"
