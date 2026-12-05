"""`TelemetryStart`: whether the process builds its telemetry, decided before anything is imported.

With no collector in the environment the answer is no, and the
OpenTelemetry SDK is never imported. With one, and without the `otel`
extra in the bundle, one warning says what is missing and nothing is
exported.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from igni_extension.members import HostLink
from igni_extension.telemetry_environment import OtlpEnvironment

if TYPE_CHECKING:
    from igni_extension.telemetry import ExtensionTelemetry

logger = logging.getLogger("igni_extension")


class TelemetryStart:
    """Builds the process's `ExtensionTelemetry` from its environment, or nothing."""

    MISSING_EXTRA = (
        "igni: igni named a telemetry collector, but this extension was bundled without "
        "igni-extension's otel extra, so nothing is exported. Depend on igni-extension[otel]."
    )
    """What is said when a collector is named and the extra is not installed."""

    @classmethod
    def for_extension(
        cls, extension_id: str, environ: Mapping[str, str] | None = None
    ) -> ExtensionTelemetry | None:
        """The process's telemetry when `environ` names a collector; else `None`.

        Args:
            extension_id: The extension's manifest id: its `service.name`.
            environ: The `OTEL_*` variables; the process's own by default.
        """
        environment = OtlpEnvironment.read(environ)
        if not environment.enabled:
            for reason in environment.refused:
                logger.warning("igni: telemetry not exported: %s", reason)
            return None
        try:
            from igni_extension.telemetry import ExtensionTelemetry
        except ImportError:
            logger.warning(cls.MISSING_EXTRA)
            return None
        return ExtensionTelemetry.from_environment(extension_id=extension_id, environ=environ)


class TracedHostLink:
    """A `HostLink` that times and traces every request on the host's object model.

    Args:
        link: The link the requests go on: the host's socket, or the offline one.
        telemetry: Where the spans and measurements go.
    """

    def __init__(self, link: HostLink, telemetry: ExtensionTelemetry) -> None:
        self._link = link
        self._telemetry = telemetry

    async def request(
        self,
        op: str,
        path: str,
        *,
        window: str | None = None,
        session: str | None = None,
        params: dict[str, Any] | None = None,
        value: Any = None,
    ) -> Any:
        with self._telemetry.host_request(op, path):
            return await self._link.request(
                op, path, window=window, session=session, params=params, value=value
            )


__all__ = ["TelemetryStart", "TracedHostLink"]
