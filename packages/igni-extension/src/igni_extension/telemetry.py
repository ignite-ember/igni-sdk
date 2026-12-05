"""`ExtensionTelemetry`: the process's traces and metrics, to the deployment's own collector.

Built only when igni hands the process a collector in the standard
`OTEL_*` variables (`igni_extension.telemetry_environment`), and only with
the `otel` extra in the bundle (`igni-extension[otel]`). It then exports:

* **traces** — `mcp`'s own span for every message igni sends
  (`tools/call <tool>`, `tools/list`, ...), which continues igni's trace
  when the request carries one (`traceparent` in its `_meta`, SEP-414): the
  telemetry installs its provider as the process's, which is where `mcp`
  writes; a span for every request on the host's object model
  (`host <op> <path>`); and a client span for every call to the
  extension's own service, which carries the trace on (`traceparent`) so
  the service's spans join it;
* **metrics** — `igni.extension.tool.duration` and
  `igni.extension.host.duration`, histograms in seconds by tool or by
  object-model path and by outcome (`error.type`), and OpenTelemetry's
  HTTP client histogram for the calls to the service;
* **logs** — only when the organisation allows content in its telemetry
  (`IGNI_OTEL_CAPTURE_CONTENT=true`): a log line can quote what the
  extension read.

A span carries names, ids, durations and outcomes. A tool's arguments and
result, a host request's parameters and value, and an exception's message,
stack trace or status text are never exported; a failure is its type.
Everything is scrubbed of credentials on the way out, without content
(`igni_extension.telemetry_scrub`).

The resource is `service.name` = the extension's id and `igni.extension.id`
the same; `OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES` (where igni
puts `service.version`) override them.
"""

from __future__ import annotations

import contextlib
import logging
import time
from collections.abc import Iterator, Mapping, MutableMapping
from types import MappingProxyType
from typing import Any, ClassVar

import httpx
from mcp.server.mcpserver.exceptions import ToolError
from opentelemetry import _logs, metrics, propagate, trace
from opentelemetry._logs import LogRecord, SeverityNumber
from opentelemetry.context import get_current
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.sdk._logs import LoggerProvider
from opentelemetry.sdk._logs.export import BatchLogRecordProcessor, LogRecordExporter
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import MetricReader, PeriodicExportingMetricReader
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SpanExporter
from opentelemetry.trace import SpanKind, Status, StatusCode
from pydantic import BaseModel, ConfigDict

from igni_extension.telemetry_environment import OtlpEnvironment, Protocol, Signal
from igni_extension.telemetry_scrub import Redactor, ScrubbingSpanExporter

logger = logging.getLogger("igni_extension")


class TelemetrySinks(BaseModel):
    """Where each signal is written: the collector's exporters, or a test's memory.

    A signal with no sink is not exported.
    """

    model_config = ConfigDict(arbitrary_types_allowed=True, use_attribute_docstrings=True)

    traces: SpanExporter | None = None
    """Where spans go."""
    metrics: MetricReader | None = None
    """What reads the metrics and pushes them."""
    logs: LogRecordExporter | None = None
    """Where log lines go."""

    @classmethod
    def otlp(cls, environment: OtlpEnvironment) -> TelemetrySinks:
        """OTLP exporters for the signals `environment` turns on, and nothing else.

        Log lines only when `environment.capture_content`. Each exporter
        reads its own address, headers, certificate, compression and
        timeout from the standard variables.

        Args:
            environment: The signals to export and how, from the process's environment.
        """
        sinks = cls()
        for target in environment.targets:
            if target.signal is Signal.LOGS and not environment.capture_content:
                continue
            try:
                sinks = sinks.model_copy(
                    update={target.signal.value: cls._exporter(target.signal, target.protocol)}
                )
            except ImportError:
                logger.warning(
                    "igni: %s are not exported: OTEL_EXPORTER_OTLP_PROTOCOL=grpc needs "
                    "igni-extension[otel-grpc] in the bundle",
                    target.signal.value,
                )
        return sinks

    @staticmethod
    def _exporter(signal: Signal, protocol: Protocol) -> Any:
        # Imported here: the gRPC exporters are a separate, heavier package,
        # and only the one asked for is loaded.
        if protocol is Protocol.GRPC:
            if signal is Signal.TRACES:
                from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import (
                    OTLPSpanExporter as GrpcSpans,
                )

                return GrpcSpans()
            if signal is Signal.METRICS:
                from opentelemetry.exporter.otlp.proto.grpc.metric_exporter import (
                    OTLPMetricExporter as GrpcMetrics,
                )

                return PeriodicExportingMetricReader(GrpcMetrics())
            from opentelemetry.exporter.otlp.proto.grpc._log_exporter import (
                OTLPLogExporter as GrpcLogs,
            )

            return GrpcLogs()
        if signal is Signal.TRACES:
            from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

            return OTLPSpanExporter()
        if signal is Signal.METRICS:
            from opentelemetry.exporter.otlp.proto.http.metric_exporter import (
                OTLPMetricExporter,
            )

            return PeriodicExportingMetricReader(OTLPMetricExporter())
        from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter

        return OTLPLogExporter()


class TelemetryLogHandler(logging.Handler):
    """Writes log lines to the logger provider, scrubbed, with their trace and span.

    The line's text, its level, where it was written and, when it carries
    one, its exception's type; nothing a caller put in `extra=` is sent.

    Args:
        provider: The logger provider the lines are written to.
    """

    SEVERITY: ClassVar[MappingProxyType[int, SeverityNumber]] = MappingProxyType(
        {
            logging.DEBUG: SeverityNumber.DEBUG,
            logging.INFO: SeverityNumber.INFO,
            logging.WARNING: SeverityNumber.WARN,
            logging.ERROR: SeverityNumber.ERROR,
            logging.CRITICAL: SeverityNumber.FATAL,
        }
    )
    """A Python level's OpenTelemetry severity."""

    def __init__(self, provider: LoggerProvider) -> None:
        super().__init__()
        self._provider = provider

    def emit(self, record: logging.LogRecord) -> None:
        try:
            body = Redactor.text(record.getMessage())
        except Exception:  # noqa: BLE001 — a malformed line is not the export's to raise
            body = Redactor.text(str(record.msg))
        attributes: dict[str, Any] = {
            "code.file.path": record.pathname,
            "code.function.name": record.funcName,
            "code.line.number": record.lineno,
        }
        if record.exc_info and record.exc_info[0] is not None:
            attributes["exception.type"] = record.exc_info[0].__name__
        self._provider.get_logger(record.name).emit(
            LogRecord(
                timestamp=int(record.created * 1e9),
                observed_timestamp=time.time_ns(),
                context=get_current(),
                severity_text="WARN" if record.levelname == "WARNING" else record.levelname,
                severity_number=self.SEVERITY.get(record.levelno, SeverityNumber.UNSPECIFIED),
                body=body,
                attributes=attributes,
            )
        )


class ExtensionTelemetry:
    """The process's providers, each built for a signal that has a sink.

    Args:
        sinks: Where each signal goes; a signal without one is not built.
        extension_id: The extension's manifest id: the resource's `service.name`
            unless `OTEL_SERVICE_NAME` or `OTEL_RESOURCE_ATTRIBUTES` names
            another, and its `igni.extension.id`.
        environment: The `OTEL_*` variables the resource's overrides are
            read from; the process's own by default.
        install_globally: Install the providers as OpenTelemetry's
            process-wide ones, where nothing else installed any first.
    """

    TOOL_DURATION = "igni.extension.tool.duration"
    """The histogram of tool calls, in seconds."""
    HOST_DURATION = "igni.extension.host.duration"
    """The histogram of requests on the host's object model, in seconds."""
    DURATION_BUCKETS: tuple[float, ...] = (
        0.005,
        0.01,
        0.025,
        0.05,
        0.075,
        0.1,
        0.25,
        0.5,
        0.75,
        1.0,
        2.5,
        5.0,
        7.5,
        10.0,
        30.0,
        60.0,
        120.0,
        300.0,
    )
    """Bucket bounds in seconds: OpenTelemetry's HTTP duration buckets, extended for long tool calls."""

    def __init__(
        self,
        sinks: TelemetrySinks,
        *,
        extension_id: str,
        environment: OtlpEnvironment | None = None,
        install_globally: bool = False,
    ) -> None:
        env = environment or OtlpEnvironment.read()
        attributes = {
            **env.resource_attributes,
            "service.name": env.service_name or extension_id,
            "igni.extension.id": extension_id,
        }
        if env.service_version:
            attributes["service.version"] = env.service_version
        self.resource = Resource.create(attributes)
        """What every span, metric and log line says it came from."""
        self.tracer_provider: TracerProvider | None = None
        """The spans' provider; `None` when spans are not exported."""
        self.meter_provider: MeterProvider | None = None
        """The metrics' provider; `None` when metrics are not exported."""
        self.logger_provider: LoggerProvider | None = None
        """The log lines' provider; `None` when log lines are not exported."""
        self._handler: TelemetryLogHandler | None = None
        if sinks.traces is not None:
            self.tracer_provider = TracerProvider(resource=self.resource)
            self.tracer_provider.add_span_processor(
                BatchSpanProcessor(ScrubbingSpanExporter(sinks.traces, content=False))
            )
        if sinks.metrics is not None:
            self.meter_provider = MeterProvider(
                resource=self.resource, metric_readers=[sinks.metrics]
            )
        if sinks.logs is not None:
            self.logger_provider = LoggerProvider(resource=self.resource)
            self.logger_provider.add_log_record_processor(BatchLogRecordProcessor(sinks.logs))
            self._handler = TelemetryLogHandler(self.logger_provider)
            logging.getLogger().addHandler(self._handler)
        tracers = self.tracer_provider or trace.NoOpTracerProvider()
        meters = self.meter_provider or metrics.NoOpMeterProvider()
        self._tracer = tracers.get_tracer("igni_extension")
        meter = meters.get_meter("igni_extension")
        self._tool_duration = meter.create_histogram(
            self.TOOL_DURATION,
            unit="s",
            description="How long each tool call took.",
            explicit_bucket_boundaries_advisory=self.DURATION_BUCKETS,
        )
        self._host_duration = meter.create_histogram(
            self.HOST_DURATION,
            unit="s",
            description="How long each request on igni's object model took.",
            explicit_bucket_boundaries_advisory=self.DURATION_BUCKETS,
        )
        if install_globally:
            self._install_globally()

    @classmethod
    def from_environment(
        cls, *, extension_id: str, environ: Mapping[str, str] | None = None
    ) -> ExtensionTelemetry | None:
        """The process's telemetry, when its environment names a collector; else `None`.

        Args:
            extension_id: The extension's manifest id.
            environ: The `OTEL_*` variables; the process's own by default.
        """
        env = OtlpEnvironment.read(environ)
        for reason in env.refused:
            logger.warning("igni: telemetry not exported: %s", reason)
        if not env.enabled:
            return None
        sinks = TelemetrySinks.otlp(env)
        if sinks.traces is None and sinks.metrics is None and sinks.logs is None:
            return None
        return cls(sinks, extension_id=extension_id, environment=env, install_globally=True)

    def _install_globally(self) -> None:
        if self.tracer_provider is not None and isinstance(
            trace.get_tracer_provider(), trace.ProxyTracerProvider
        ):
            trace.set_tracer_provider(self.tracer_provider)
        if self.meter_provider is not None and type(metrics.get_meter_provider()).__name__ == (
            "_ProxyMeterProvider"
        ):
            metrics.set_meter_provider(self.meter_provider)
        if self.logger_provider is not None and type(_logs.get_logger_provider()).__name__ == (
            "ProxyLoggerProvider"
        ):
            _logs.set_logger_provider(self.logger_provider)

    # ── What is traced ──────────────────────────────────────────────

    @contextlib.contextmanager
    def tool_call(self, tool: str) -> Iterator[None]:
        """A measurement around one tool call; its span is `mcp`'s own (`tools/call <tool>`).

        Args:
            tool: The tool's name in this code.
        """
        started = time.perf_counter()
        outcome: dict[str, str] = {}
        try:
            yield
        except BaseException as error:
            outcome = self._outcome(error)
            raise
        finally:
            self._tool_duration.record(
                time.perf_counter() - started, {"gen_ai.tool.name": tool, **outcome}
            )

    @contextlib.contextmanager
    def host_request(self, op: str, path: str) -> Iterator[None]:
        """A span and a measurement around one request on the host's object model.

        Args:
            op: `get`, `set` or `call`.
            path: The object model's path: `notifications.notify`.
        """
        attributes = {"igni.host.op": op, "igni.host.path": path}
        started = time.perf_counter()
        outcome: dict[str, str] = {}
        with self._tracer.start_as_current_span(
            f"host {op} {path}",
            kind=SpanKind.CLIENT,
            attributes=attributes,
            record_exception=False,
            set_status_on_exception=False,
        ) as span:
            try:
                yield
            except BaseException as error:
                outcome = self._outcome(error)
                span.set_attributes(outcome)
                # The type, never the message: it can quote what failed.
                span.set_status(Status(StatusCode.ERROR))
                raise
            finally:
                self._host_duration.record(time.perf_counter() - started, {**attributes, **outcome})

    def instrument_client(self, client: httpx.AsyncClient) -> None:
        """A client span, the call metrics and `traceparent` on every call through `client`.

        Args:
            client: An HTTP client the process reaches its service with.
        """
        HTTPXClientInstrumentor.instrument_client(
            client,
            tracer_provider=self.tracer_provider or trace.NoOpTracerProvider(),
            meter_provider=self.meter_provider or metrics.NoOpMeterProvider(),
        )

    @staticmethod
    def inject(headers: MutableMapping[str, str]) -> None:
        """Put the current trace (`traceparent`) in `headers`: a WebSocket's, which httpx
        does not open.

        Args:
            headers: The headers a request is about to be sent with.
        """
        propagate.inject(headers)

    def force_flush(self) -> None:
        """Export everything held now."""
        for provider in (self.tracer_provider, self.meter_provider, self.logger_provider):
            if provider is not None:
                provider.force_flush()

    def shutdown(self) -> None:
        """Export what is held, close the exporters, and stop taking log lines."""
        if self._handler is not None:
            logging.getLogger().removeHandler(self._handler)
            self._handler = None
        for provider in (self.tracer_provider, self.meter_provider, self.logger_provider):
            if provider is not None:
                provider.shutdown()

    # ── Internals ───────────────────────────────────────────────────

    @staticmethod
    def _outcome(error: BaseException) -> dict[str, str]:
        """`error.type`: the exception's type, the tool's own where `mcp` wrapped it."""
        # A tool's failure reaches igni as a `ToolError` raised from the
        # exception the tool raised: that one is the outcome.
        failed = error.__cause__ if isinstance(error, ToolError) else None
        return {"error.type": type(failed or error).__name__}


__all__ = ["ExtensionTelemetry", "TelemetryLogHandler", "TelemetrySinks"]
