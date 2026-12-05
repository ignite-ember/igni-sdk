"""`TelemetryStart`: whether a service builds its telemetry, decided before anything is imported.

With no collector in the environment the answer is no, and the
OpenTelemetry SDK is never imported. With one, and without the `otel`
extra, one warning says what is missing and nothing is exported.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import TYPE_CHECKING

from igni_service.errors import BundleError
from igni_service.registration import ExtensionBundle
from igni_service.settings import IgniSettings
from igni_service.telemetry_environment import OtlpEnvironment

if TYPE_CHECKING:
    from igni_service.telemetry import ServiceTelemetry

logger = logging.getLogger("igni_service")


class TelemetryStart:
    """Builds a service's `ServiceTelemetry` from its settings and environment, or nothing."""

    MISSING_EXTRA = (
        "igni: OTEL_EXPORTER_OTLP_ENDPOINT is set, but igni-service was installed without "
        "its otel extra, so nothing is exported. Install igni-service[otel]."
    )
    """What is said when a collector is named and the extra is not installed."""

    @classmethod
    def for_service(
        cls, settings: IgniSettings, environ: Mapping[str, str] | None = None
    ) -> ServiceTelemetry | None:
        """The service's telemetry when `environ` names a collector; else `None`.

        `service.name` is the extension's id from the bundle the service
        ships, and `service.version` its version; without a bundle,
        `SERVICE_NAME` and no version.

        Args:
            settings: The service's settings: its name, and the bundle it ships.
            environ: The `OTEL_*` variables; the process's own by default.
        """
        environment = OtlpEnvironment.read(environ)
        if not environment.enabled:
            for reason in environment.refused:
                logger.warning("igni: telemetry not exported: %s", reason)
            return None
        try:
            from igni_service.telemetry import ServiceTelemetry
        except ImportError:
            logger.warning(cls.MISSING_EXTRA)
            return None
        bundle = cls._bundle(settings.extension_bundle_path)
        return ServiceTelemetry.from_environment(
            service_name=bundle.extension_id if bundle else settings.service_name,
            service_version=bundle.version if bundle else "",
            extension_id=bundle.extension_id if bundle else "",
            environment=environment,
        )

    @staticmethod
    def _bundle(path: str) -> ExtensionBundle | None:
        if not path:
            return None
        try:
            return ExtensionBundle.at(path)
        except (BundleError, OSError) as exc:
            logger.warning("igni: telemetry names the service, not its extension: %s", exc)
            return None


__all__ = ["TelemetryStart"]
