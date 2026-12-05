"""The host's object-model version against this SDK's, under EXTENSIBILITY §8."""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass

from igni_extension.errors import SchemaMismatch
from igni_extension.host_model import SCHEMA_VERSION

logger = logging.getLogger(__name__)

_SEMVER = re.compile(r"(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.+-]*)?")


def _major_minor(version: str) -> tuple[int, int] | None:
    """`(major, minor)` of a semver string, or None when it is not one."""
    match = _SEMVER.fullmatch(version)
    return (int(match[1]), int(match[2])) if match else None


@dataclass(frozen=True)
class SchemaCheck:
    """What the host's `hello` said about its schema, held against what this SDK was generated from.

    A different major raises `SchemaMismatch`. A newer host minor only adds
    members this SDK cannot name, so it is noted at debug level. An older
    host minor may lack members this SDK offers: that is a warning on
    connecting, and the host's `not_found` for a member then says which
    version it needs. A host that says no version, or one that is not
    semver, is not checked.
    """

    host: str
    """The version the host said; empty when it said none."""
    sdk: str = SCHEMA_VERSION
    """The version this SDK's host model was generated from."""

    @property
    def host_is_older(self) -> bool:
        """The same major and an older minor: members this SDK offers may not exist there."""
        host, sdk = _major_minor(self.host), _major_minor(self.sdk)
        return host is not None and sdk is not None and host[0] == sdk[0] and host[1] < sdk[1]

    def verify(self) -> None:
        """Raise `SchemaMismatch` for a different major version; log the other differences."""
        if not self.host:
            logger.debug("igni: the host did not say its schema version; it is not checked")
            return
        host, sdk = _major_minor(self.host), _major_minor(self.sdk)
        if host is None or sdk is None:
            logger.warning(
                "igni: the host's schema version %r is not semver; it is not checked", self.host
            )
            return
        if host[0] != sdk[0]:
            raise SchemaMismatch(self.host, self.sdk)
        if self.host_is_older:
            logger.warning("igni: %s", self.missing_member_note())
        elif host[1] > sdk[1]:
            logger.debug(
                "igni: the host's schema %s is newer than the %s this SDK was generated from; "
                "its new members are not reachable through ext.host",
                self.host,
                self.sdk,
            )

    def missing_member_note(self) -> str:
        """Why a member this SDK offers may be missing from an older host, and what fixes it."""
        major, minor = _major_minor(self.sdk) or (0, 0)
        return (
            f"this igni's host schema is {self.host}, older than the {self.sdk} igni-extension "
            f"was generated from, so a member added after {self.host} is not there: it needs "
            f"igni with host schema {major}.{minor} or later"
        )


__all__ = ["SchemaCheck"]
