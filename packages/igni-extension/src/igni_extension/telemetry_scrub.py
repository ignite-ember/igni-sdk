"""What never leaves this process in its telemetry: tokens, secrets, query strings.

The spans and log lines go to the deployment's own collector, and still
carry no credential there. Every span and log line is scrubbed on
its way out:

* a URL attribute (`url.full`, `http.url`, `http.target`) loses its query
  string and any user and password in it, and `url.query` is dropped: an
  OAuth `code`, a `state` or a signed link's signature rides in a query;
* a captured header that carries a credential (`Authorization`, `Cookie`,
  `Set-Cookie`, anything named for a token, a secret or a key) is
  replaced by `[redacted]`;
* in every other text — attributes, exception messages and stack traces,
  a status's description, a log line — a JWT, a `Bearer`/`Basic`
  credential, a private key block and a `token=`/`code=`/`secret=`-style
  query parameter are replaced by `[redacted]`.

Names, routes, ids, status codes, durations and outcomes are kept, and so
is what the author's own code records on its own spans, scrubbed the same
way. Where a failure's own words may quote content — in an extension's
process, which reads the person's files and chats — the scrubbing is
**without content** (`ScrubbingSpanExporter(content=False)`): an exception
keeps its type and loses its message and stack trace, and a status loses
its description.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import ClassVar
from urllib.parse import urlsplit, urlunsplit

from opentelemetry.sdk.trace import Event, ReadableSpan
from opentelemetry.sdk.trace.export import SpanExporter, SpanExportResult
from opentelemetry.trace import Status
from opentelemetry.util.types import Attributes, AttributeValue

REDACTED = "[redacted]"


class Redactor:
    """Replaces credentials in text, URLs and attributes with `[redacted]`."""

    PATTERNS: ClassVar[tuple[tuple[re.Pattern[str], str], ...]] = (
        (
            re.compile(
                r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----",
                re.DOTALL,
            ),
            REDACTED,
        ),
        (re.compile(r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*"), REDACTED),
        (re.compile(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+"), rf"\1 {REDACTED}"),
        (
            re.compile(
                r"(?i)([?&;](?:access_token|refresh_token|id_token|token|code|state|secret|"
                r"client_secret|password|api_key|apikey|key|signature|sig)=)[^&#\s]+"
            ),
            rf"\1{REDACTED}",
        ),
    )
    """What is replaced in any text, in order."""

    URL_KEYS: ClassVar[frozenset[str]] = frozenset({"url.full", "http.url", "http.target"})
    """Attributes holding a URL, whose query string and user info are dropped."""
    DROPPED_KEYS: ClassVar[frozenset[str]] = frozenset({"url.query"})
    """Attributes dropped whole."""
    HEADER_PREFIXES: ClassVar[tuple[str, ...]] = ("http.request.header.", "http.response.header.")
    """Where a captured header's attribute starts."""
    SECRET_HEADER_WORDS: ClassVar[tuple[str, ...]] = (
        "authorization",
        "cookie",
        "token",
        "secret",
        "key",
        "password",
        "signature",
    )
    """A captured header with any of these in its name is replaced whole."""

    @classmethod
    def text(cls, value: str) -> str:
        """`value` with every credential in it replaced.

        Args:
            value: The text: a log line, an exception's message, an attribute.
        """
        for pattern, replacement in cls.PATTERNS:
            value = pattern.sub(replacement, value)
        return value

    @classmethod
    def url(cls, value: str) -> str:
        """`value` without its query string, fragment, user or password.

        Args:
            value: A URL, or a path with a query (`/callback?code=…`).
        """
        try:
            parts = urlsplit(value)
            port = parts.port
        except ValueError:
            return REDACTED
        host = parts.hostname or ""
        if ":" in host:
            host = f"[{host}]"
        netloc = f"{host}:{port}" if port else host
        return urlunsplit((parts.scheme, netloc, parts.path, "", ""))

    @classmethod
    def value(cls, key: str, value: AttributeValue) -> AttributeValue | None:
        """One attribute's value as it may be exported; `None` drops it.

        Args:
            key: The attribute's name.
            value: Its value.
        """
        if key in cls.DROPPED_KEYS:
            return None
        if key.startswith(cls.HEADER_PREFIXES):
            name = key.rsplit(".", 1)[-1].lower()
            if any(word in name for word in cls.SECRET_HEADER_WORDS):
                return (REDACTED,)
        if isinstance(value, str):
            return cls.url(value) if key in cls.URL_KEYS else cls.text(value)
        if isinstance(value, Sequence) and value and isinstance(value[0], str):
            return tuple(cls.text(str(item)) for item in value)
        return value

    @classmethod
    def attributes(cls, attributes: Attributes) -> dict[str, AttributeValue]:
        """Every attribute as it may be exported.

        Args:
            attributes: A span's, an event's or a log line's attributes.
        """
        kept: dict[str, AttributeValue] = {}
        for key, value in (attributes or {}).items():
            scrubbed = cls.value(key, value)
            if scrubbed is not None:
                kept[key] = scrubbed
        return kept

    CONTENT_KEYS: ClassVar[frozenset[str]] = frozenset(
        {"exception.message", "exception.stacktrace", "exception.escaped"}
    )
    """What an exception event loses without content: its own words."""

    @classmethod
    def span(cls, span: ReadableSpan, *, content: bool = True) -> ReadableSpan:
        """A copy of `span` as it may be exported.

        Args:
            span: The span as it was recorded.
            content: Whether a failure's own words are kept (scrubbed); without
                content an exception keeps only its type and a status its code.
        """
        description = span.status.description if content else None
        return ReadableSpan(
            name=cls.text(span.name),
            context=span.context,
            parent=span.parent,
            resource=span.resource,
            attributes=cls.attributes(span.attributes),
            events=[
                Event(
                    name=event.name,
                    attributes={
                        key: value
                        for key, value in cls.attributes(event.attributes).items()
                        if content or key not in cls.CONTENT_KEYS
                    },
                    timestamp=event.timestamp,
                )
                for event in span.events
            ],
            links=span.links,
            kind=span.kind,
            status=Status(span.status.status_code, cls.text(description) if description else None),
            start_time=span.start_time,
            end_time=span.end_time,
            instrumentation_scope=span.instrumentation_scope,
        )


class ScrubbingSpanExporter(SpanExporter):
    """Hands the exporter it wraps scrubbed copies of every span (`Redactor.span`).

    Args:
        inner: The exporter the scrubbed spans go to: the collector's, or a test's.
        content: Whether a failure's own words are kept, scrubbed of credentials.
    """

    def __init__(self, inner: SpanExporter, *, content: bool = True) -> None:
        self._inner = inner
        self._content = content

    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        return self._inner.export([Redactor.span(s, content=self._content) for s in spans])

    def shutdown(self) -> None:
        self._inner.shutdown()

    def force_flush(self, timeout_millis: int = 30000) -> bool:
        return self._inner.force_flush(timeout_millis)


__all__ = ["REDACTED", "Redactor", "ScrubbingSpanExporter"]
