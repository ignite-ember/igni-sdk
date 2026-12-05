"""What can go wrong, by who has to act on it."""

from __future__ import annotations

from enum import StrEnum


class IgniExtensionError(Exception):
    """Anything this SDK raises on purpose."""


class NotSignedIn(IgniExtensionError):
    """Nobody is signed in to igni, so there is no token for the service.

    The person can fix this: signing in to igni is the answer.
    """

    def __init__(self, message: str = "Sign in to igni to reach this extension's service.") -> None:
        super().__init__(message)


class NotConfigured(IgniExtensionError):
    """igni did not start this process with what the call needs.

    Running outside igni, or an extension that belongs to no service.
    """


class HostUnavailable(IgniExtensionError):
    """The igni host that started this process did not answer as expected."""


class SchemaMismatch(IgniExtensionError):
    """The igni host speaks another major version of the object model than this SDK was made from.

    A major version changes or removes members (EXTENSIBILITY §8), so the
    two cannot be trusted to mean the same thing by a member's name.
    `host_version` and `sdk_version` are the two versions; the message
    says which side to upgrade.
    """

    def __init__(self, host_version: str, sdk_version: str) -> None:
        self.host_version = host_version
        """The schema version the host said it speaks."""
        self.sdk_version = sdk_version
        """The schema version this SDK's host model was generated from."""
        host_major, sdk_major = (int(v.split(".", 1)[0]) for v in (host_version, sdk_version))
        if host_major > sdk_major:
            upgrade = (
                f"upgrade igni-extension to a release generated from host schema {host_major}.x"
            )
        else:
            upgrade = (
                f"upgrade igni to a release whose host schema is {sdk_major}.x, or use an "
                f"igni-extension generated from host schema {host_major}.x"
            )
        super().__init__(
            f"igni's host object model is version {host_version} and this igni-extension "
            f"was generated from {sdk_version}: a different major version changes or removes "
            f"members, so they cannot work together — {upgrade}"
        )


class HostErrorCode(StrEnum):
    """Why the igni host refused or failed a request. Each is the string it was."""

    NOT_GRANTED = "not_granted"
    """The manifest's `permissions.host` does not grant the object."""
    NOT_FOUND = "not_found"
    """No such member, or nothing at that id."""
    INVALID = "invalid"
    """The request was malformed: a wrong type, a value out of range."""
    READ_ONLY = "read_only"
    """The property cannot be set."""
    STAGE_2 = "stage_2"
    """Defined in the model, not yet available in this igni."""
    REFUSED = "refused"
    """The person could not have done it either."""
    UNAVAILABLE = "unavailable"
    """What answers it (igni's decision model) could not be started."""
    FAILED = "failed"
    """It was tried and failed."""


class HostError(IgniExtensionError):
    """The igni host refused a request on `ext.host`, or it failed there.

    `code` says which, for code to branch on: `not_granted` (the manifest's
    `permissions.host` lacks the object), `not_found`, `invalid`,
    `read_only`, `stage_2` (defined, not yet available), `refused` (the
    person could not have done it either), `unavailable` (what answers it,
    igni's decision model, could not be started), `failed`. The message is
    a sentence for the extension's author.

    `code` is a `HostErrorCode` — a `StrEnum`, so `code == "not_granted"`
    still holds — or, for a code a newer igni sends that this SDK does not
    know yet, the plain string.
    """

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        known = {member.value: member for member in HostErrorCode}
        self.code: str = known.get(code, code)
        """Why, for code to branch on: a `HostErrorCode`, or the plain string for a code this SDK
        does not know.
        """
        self.message = message
        """The host's sentence for the extension's author."""
