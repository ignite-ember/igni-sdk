"""Whether, and where, this process exports its telemetry: the standard `OTEL_*` variables.

The process exports to the deployment's own OpenTelemetry collector and to
nothing else. There is no default endpoint: with no
`OTEL_EXPORTER_OTLP_ENDPOINT` (or a signal's own
`OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT`) nothing is built and nothing is
sent, and the OpenTelemetry SDK is not even imported. Each signal is read
the way the OpenTelemetry specification writes it:

* `OTEL_SDK_DISABLED=true` turns every signal off;
* `OTEL_TRACES_EXPORTER`, `OTEL_METRICS_EXPORTER`, `OTEL_LOGS_EXPORTER` set
  to anything without `otlp` in it (`none`) turn that signal off;
* `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT`, else `OTEL_EXPORTER_OTLP_ENDPOINT`,
  is where it goes; empty, it goes nowhere;
* `OTEL_EXPORTER_OTLP_<SIGNAL>_PROTOCOL`, else `OTEL_EXPORTER_OTLP_PROTOCOL`,
  is `http/protobuf` (the default) or `grpc`.

Headers, certificates, compression, timeouts, batching, sampling and
resource attributes are the exporters' and the SDK's own variables, read
by them as the specification says (`OTEL_EXPORTER_OTLP_HEADERS`,
`OTEL_EXPORTER_OTLP_CERTIFICATE`, `OTEL_TRACES_SAMPLER`,
`OTEL_RESOURCE_ATTRIBUTES`, ...).
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from enum import StrEnum
from typing import ClassVar
from urllib.parse import unquote

from pydantic import BaseModel, ConfigDict, Field


class Signal(StrEnum):
    """One kind of telemetry, as the `OTEL_*` variables name it."""

    TRACES = "traces"
    """Spans: each request answered, and each call made."""
    METRICS = "metrics"
    """Counts, durations and failures."""
    LOGS = "logs"
    """Log lines, scrubbed of tokens."""


class Protocol(StrEnum):
    """How a signal is sent to the collector."""

    HTTP = "http/protobuf"
    """OTLP over HTTP, port 4318 by convention: the default."""
    GRPC = "grpc"
    """OTLP over gRPC, port 4317; needs `opentelemetry-exporter-otlp-proto-grpc`."""


class SignalTarget(BaseModel):
    """Where one signal goes."""

    model_config = ConfigDict(frozen=True, use_attribute_docstrings=True)

    signal: Signal
    """The signal."""
    endpoint: str
    """The collector's address for it, as the variable gave it."""
    protocol: Protocol
    """How it is sent."""


class OtlpEnvironment(BaseModel):
    """The signals this process exports, read from its environment."""

    model_config = ConfigDict(frozen=True, use_attribute_docstrings=True)

    targets: tuple[SignalTarget, ...] = ()
    """One per signal that is exported; empty when nothing is."""
    refused: tuple[str, ...] = ()
    """Why a signal named an endpoint and is still not exported, one sentence each."""
    service_name: str = ""
    """`OTEL_SERVICE_NAME`, or `service.name` in `OTEL_RESOURCE_ATTRIBUTES`; empty when neither."""
    service_version: str = ""
    """`service.version` in `OTEL_RESOURCE_ATTRIBUTES`; empty when it is not there."""
    resource_attributes: dict[str, str] = Field(default_factory=dict)
    """Every attribute `OTEL_RESOURCE_ATTRIBUTES` names, `service.name` and
    `service.version` among them."""
    capture_content: bool = False
    """`IGNI_OTEL_CAPTURE_CONTENT=true`, which igni sets only when the organisation
    allows content in its telemetry: an extension's process exports its log lines then."""

    TRUTHY: ClassVar[frozenset[str]] = frozenset({"1", "true", "yes", "on"})
    """What `OTEL_SDK_DISABLED` reads as on."""

    @property
    def enabled(self) -> bool:
        """Whether any signal is exported."""
        return bool(self.targets)

    def target(self, signal: Signal) -> SignalTarget | None:
        """Where `signal` goes, or `None` when it is not exported.

        Args:
            signal: The signal asked about.
        """
        return next((t for t in self.targets if t.signal is signal), None)

    @classmethod
    def read(cls, environ: Mapping[str, str] | None = None) -> OtlpEnvironment:
        """The signals `environ` turns on: `os.environ` when it is not given.

        Args:
            environ: The variables read; the process's own environment by default.
        """
        env = os.environ if environ is None else environ
        resource = cls._resource_attributes(env.get("OTEL_RESOURCE_ATTRIBUTES", ""))
        service_name = env.get("OTEL_SERVICE_NAME", "").strip() or resource.get("service.name", "")
        if env.get("OTEL_SDK_DISABLED", "").strip().lower() in cls.TRUTHY:
            return cls(service_name=service_name, resource_attributes=resource)
        targets: list[SignalTarget] = []
        refused: list[str] = []
        for signal in Signal:
            key = signal.value.upper()
            exporter = env.get(f"OTEL_{key}_EXPORTER", "").strip().lower()
            if exporter and "otlp" not in {name.strip() for name in exporter.split(",")}:
                continue
            endpoint = (
                env.get(f"OTEL_EXPORTER_OTLP_{key}_ENDPOINT", "").strip()
                or env.get("OTEL_EXPORTER_OTLP_ENDPOINT", "").strip()
            )
            if not endpoint:
                continue
            raw = (
                env.get(f"OTEL_EXPORTER_OTLP_{key}_PROTOCOL", "").strip()
                or env.get("OTEL_EXPORTER_OTLP_PROTOCOL", "").strip()
                or Protocol.HTTP.value
            )
            try:
                protocol = Protocol(raw)
            except ValueError:
                refused.append(
                    f"{signal.value}: protocol {raw!r} is not one this process sends "
                    "(http/protobuf or grpc)"
                )
                continue
            targets.append(SignalTarget(signal=signal, endpoint=endpoint, protocol=protocol))
        return cls(
            targets=tuple(targets),
            refused=tuple(refused),
            service_name=service_name,
            service_version=resource.get("service.version", ""),
            resource_attributes=resource,
            capture_content=env.get("IGNI_OTEL_CAPTURE_CONTENT", "").strip().lower() in cls.TRUTHY,
        )

    @staticmethod
    def _resource_attributes(raw: str) -> dict[str, str]:
        """`key=value,key2=value2`, values URL-decoded, as the specification writes them."""
        found: dict[str, str] = {}
        for pair in raw.split(","):
            key, sep, value = pair.partition("=")
            if sep and key.strip():
                found[key.strip()] = unquote(value.strip())
        return found


__all__ = ["OtlpEnvironment", "Protocol", "Signal", "SignalTarget"]
