"""`ServiceTelemetry`: a service's traces, metrics and logs, to the deployment's own collector.

Built only when the environment names a collector
(`igni_service.telemetry_environment`), and only with the `otel` extra
installed (`pip install 'igni-service[otel]'`). It then exports:

* **traces** — a server span for every request the service answers,
  continuing the trace of whoever called (`traceparent`: igni server
  calling for an erasure, an extension's process calling as a person), and
  a client span for every call the service makes to igni server, which
  carries the trace on (`traceparent`) so igni server's spans join it;
* **metrics** — the requests the service answers and the calls it makes,
  as OpenTelemetry's HTTP histograms: their count, their duration, their
  status (`http.server.duration`, `http.client.duration` in milliseconds by
  default; `http.server.request.duration`, `http.client.request.duration` in
  seconds while `OTEL_SEMCONV_STABILITY_OPT_IN=http` asks for them);
* **logs** — every log line that reaches the root logger, with the trace
  and span it was written in.

Everything is scrubbed of credentials on the way out
(`igni_service.telemetry_scrub`). The resource names the service:
`service.name` is the extension's id from its bundle (else `SERVICE_NAME`),
`service.version` the extension's version; `OTEL_SERVICE_NAME` and
`OTEL_RESOURCE_ATTRIBUTES` override both.

The providers are installed as OpenTelemetry's process-wide ones when
nothing else installed any first, so spans the service's own code makes
(`opentelemetry.trace.get_tracer(__name__)`) land in the same traces.
"""

from __future__ import annotations

import logging
import time
from types import MappingProxyType
from typing import Any, ClassVar

import httpx
from fastapi import FastAPI
from opentelemetry import _logs, metrics, trace
from opentelemetry._logs import LogRecord, SeverityNumber
from opentelemetry.context import get_current
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.sdk._logs import LoggerProvider
from opentelemetry.sdk._logs.export import BatchLogRecordProcessor, LogRecordExporter
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import MetricReader, PeriodicExportingMetricReader
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SpanExporter
from pydantic import BaseModel, ConfigDict

from igni_service.telemetry_environment import OtlpEnvironment, Protocol, Signal
from igni_service.telemetry_scrub import Redactor, ScrubbingSpanExporter

logger = logging.getLogger("igni_service")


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

        Each exporter reads its own address, headers, certificate,
        compression and timeout from the standard variables.

        Args:
            environment: The signals to export and how, from the process's environment.
        """
        sinks = cls()
        for target in environment.targets:
            try:
                sinks = sinks.model_copy(
                    update={target.signal.value: cls._exporter(target.signal, target.protocol)}
                )
            except ImportError:
                logger.warning(
                    "igni: %s are not exported: OTEL_EXPORTER_OTLP_PROTOCOL=grpc needs "
                    "opentelemetry-exporter-otlp-proto-grpc installed beside igni-service[otel]",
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
    one, its exception's type, message and stack trace; nothing a caller
    put in `extra=` is sent.

    Args:
        provider: The logger provider the lines are written to.
    """

    igni_telemetry: ClassVar[bool] = True
    """Marks this handler as the export, not a place a person reads lines
    (`igni_service.logs.ServiceLogs`)."""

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
            error = record.exc_info[1]
            attributes["exception.type"] = record.exc_info[0].__name__
            if error is not None:
                attributes["exception.message"] = Redactor.text(str(error))
            attributes["exception.stacktrace"] = Redactor.text(self._stack(record))
        severity = self.SEVERITY.get(record.levelno, SeverityNumber.UNSPECIFIED)
        self._provider.get_logger(record.name).emit(
            LogRecord(
                timestamp=int(record.created * 1e9),
                observed_timestamp=time.time_ns(),
                context=get_current(),
                severity_text="WARN" if record.levelname == "WARNING" else record.levelname,
                severity_number=severity,
                body=body,
                attributes=attributes,
            )
        )

    @staticmethod
    def _stack(record: logging.LogRecord) -> str:
        return logging.Formatter().formatException(record.exc_info) if record.exc_info else ""


class ServiceTelemetry:
    """The service's providers, each built for a signal that has a sink.

    Args:
        sinks: Where each signal goes; a signal without one is not built.
        service_name: The resource's `service.name`, unless
            `OTEL_SERVICE_NAME` or `OTEL_RESOURCE_ATTRIBUTES` names another.
        service_version: The resource's `service.version`, under the same rule.
        extension_id: The extension the service ships, as `igni.extension.id`.
        environment: The `OTEL_*` variables the resource's overrides are
            read from; the process's own by default.
        install_globally: Install the providers as OpenTelemetry's
            process-wide ones, where nothing else installed any first.
    """

    def __init__(
        self,
        sinks: TelemetrySinks,
        *,
        service_name: str,
        service_version: str = "",
        extension_id: str = "",
        environment: OtlpEnvironment | None = None,
        install_globally: bool = False,
    ) -> None:
        env = environment or OtlpEnvironment.read()
        attributes = {
            **env.resource_attributes,
            "service.name": env.service_name or service_name,
        }
        version = env.service_version or service_version
        if version:
            attributes["service.version"] = version
        if extension_id:
            attributes["igni.extension.id"] = extension_id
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
                BatchSpanProcessor(ScrubbingSpanExporter(sinks.traces))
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
        if install_globally:
            self._install_globally()

    @classmethod
    def from_environment(
        cls,
        *,
        service_name: str,
        service_version: str = "",
        extension_id: str = "",
        environment: OtlpEnvironment | None = None,
    ) -> ServiceTelemetry | None:
        """The service's telemetry, when its environment names a collector; else `None`.

        Args:
            service_name: The resource's `service.name`, unless the environment names another.
            service_version: The resource's `service.version`, under the same rule.
            extension_id: The extension the service ships, as `igni.extension.id`.
            environment: The `OTEL_*` variables, read; the process's own by default.
        """
        env = environment or OtlpEnvironment.read()
        for reason in env.refused:
            logger.warning("igni: telemetry not exported: %s", reason)
        if not env.enabled:
            return None
        sinks = TelemetrySinks.otlp(env)
        if sinks.traces is None and sinks.metrics is None and sinks.logs is None:
            return None
        return cls(
            sinks,
            service_name=service_name,
            service_version=service_version,
            extension_id=extension_id,
            environment=env,
            install_globally=True,
        )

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

    def instrument_app(self, app: FastAPI) -> None:
        """A server span and the request metrics for every request `app` answers.

        The trace of a caller that sends `traceparent` is continued.

        Args:
            app: The service's FastAPI app.
        """
        FastAPIInstrumentor.instrument_app(
            app,
            tracer_provider=self.tracer_provider or trace.NoOpTracerProvider(),
            meter_provider=self.meter_provider or metrics.NoOpMeterProvider(),
            exclude_spans=["receive", "send"],
        )

    def instrument_client(self, client: httpx.AsyncClient) -> None:
        """A client span, the call metrics and `traceparent` on every call through `client`.

        Args:
            client: The HTTP client the service reaches igni server with.
        """
        HTTPXClientInstrumentor.instrument_client(
            client,
            tracer_provider=self.tracer_provider or trace.NoOpTracerProvider(),
            meter_provider=self.meter_provider or metrics.NoOpMeterProvider(),
        )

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


__all__ = ["ServiceTelemetry", "TelemetryLogHandler", "TelemetrySinks"]
