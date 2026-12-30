"""Where an igni is: on this machine, or in Fleet behind its gateway.

A target knows how to open igni's socket, and what to do when it closes.
Both speak the same protocol once open — the gateway relays igni's frames
unchanged — so everything above the target is the same code.
"""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from contextlib import AbstractAsyncContextManager
from pathlib import Path
from typing import Protocol
from urllib.parse import urlencode, urlsplit, urlunsplit

import httpx
from pydantic import BaseModel, ConfigDict, JsonValue, ValidationError
from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import InvalidHandshake, InvalidStatus
from websockets.typing import Subprotocol

from igni_client.access import Standing
from igni_client.auth.tokens import TokenSource
from igni_client.cloud import CloudIgni, checked_gateway, discover, insecure_gateway_allowed
from igni_client.errors import (
    GROUP_LOCAL_ONLY,
    AuthError,
    GroupIsLocalOnly,
    NotAllowed,
    NotSupported,
    Unavailable,
    reason_token,
)
from igni_client.queue import QUEUE_SUBPROTOCOL, BusyBody, retry_after

#: The subprotocol igni speaks, locally and through the gateway.
SUBPROTOCOL = Subprotocol("igni.v1")
#: A local igni started by the desktop app wants its per-launch token offered as a subprotocol.
TOKEN_PROTOCOL_PREFIX = "igni-token."  # noqa: S105 — a subprotocol prefix, not a secret
#: Where `Local` finds an approver token when none is passed.
APPROVER_TOKEN_ENV = "IGNI_APPROVER_TOKEN"  # noqa: S105 — an environment variable's name, not a secret
#: igni's frames are at most this large.
MAX_FRAME = 64 * 1024 * 1024
#: Opening may wait on a VM being woken; the gateway holds a client up to 20 s by default.
OPEN_TIMEOUT = 30.0
#: A space's id, as the gateway takes one.
SPACE_ID = re.compile(r"[A-Za-z0-9\-_.@+=]{1,200}")


class Target(Protocol):
    """How to reach one igni."""

    #: Whether a closed socket is worth opening again: Fleet wakes the VM
    #: again, while a local igni that went away has stopped.
    reconnects: bool

    async def open(self) -> ClientConnection: ...

    async def aclose(self) -> None: ...

    def describe(self) -> str: ...

    @property
    def standing(self) -> Standing:
        """What igni lets this connection do, where it is known (`igni_client.access`)."""
        ...


class RefusalBody(BaseModel):
    """What a refused handshake says in its body, when it is OAuth's error object."""

    model_config = ConfigDict(extra="ignore")

    error_description: JsonValue = None
    error: JsonValue = None

    @classmethod
    def reason_in(cls, body: str) -> str:
        """The reason `body` gives: OAuth's description or code, else the body itself."""
        try:
            parsed = cls.model_validate_json(body)
        except ValidationError:  # not JSON, or JSON that is not an object
            return body
        return str(parsed.error_description or parsed.error or body)

    @classmethod
    def local_only(cls, body: str) -> bool:
        """Whether `body` refuses because the person's group runs igni only on the desktop."""
        try:
            parsed = cls.model_validate_json(body)
        except ValidationError:
            return reason_token(body) == GROUP_LOCAL_ONLY
        return GROUP_LOCAL_ONLY in (
            reason_token(str(parsed.error or "")),
            reason_token(str(parsed.error_description or "")),
        )


class BackendLock(BaseModel):
    """The lockfile a running igni writes in its project, `.igni/backend.lock`.

    igni writes more (its pid, wire version, start time); a client needs the
    port, and the token a program attaches with when igni takes one.
    """

    model_config = ConfigDict(extra="ignore")

    port: int
    ws_token: str | None = None


def _refusal(exc: InvalidStatus, where: str) -> Exception:
    status = exc.response.status_code
    body = bytes(exc.response.body or b"").decode(errors="replace").strip()
    detail = RefusalBody.reason_in(body)
    if status == 401:
        return AuthError(f"{where} refused the credential: {detail or 'unauthorized'}")
    if status == 403 and RefusalBody.local_only(body):
        return GroupIsLocalOnly(
            f"{where} refused the connection: the person's group runs igni only on their "
            f"own computer ({detail}); use the local igni"
        )
    if status == 403:
        return NotAllowed(f"{where} refused the connection: {detail or 'forbidden'}")
    return Unavailable(
        f"{where} answered {status}: {detail}",
        retry_after=retry_after(exc.response.headers.get("Retry-After")),
        queue=BusyBody.queue_of(body) if status == 503 else None,
    )


class Local:
    """An igni running on this machine — the desktop app's, or one started by hand.

    By default it is found from the lockfile a running igni writes in its
    project, `<project_dir>/.igni/backend.lock`, which also carries the
    token a program attaches with when the desktop app launched it. Pass
    `url` and `token` to name one directly, such as a backend started by
    hand (`python -m igni_core.backend --ws-port 8765`): it mints its own
    window token and prints it once to stderr, so
    `Local(url=..., token="<the printed token>")` connects as igni's window.
    `Local(project_dir=...)` finds the lockfile instead and attaches as a
    program with the token igni publishes there (it approves nothing).
    Only a backend started with `IGNI_DEV_NO_WS_TOKEN=1`, the development
    opt-out, takes no token: every connection, `Local(url=...)` without one
    included, is its window.

    A program attached with the lockfile's token runs sessions but cannot
    answer the agent's approval requests: the agent can read the lockfile
    too. To approve, pass `approver_token` (or set `IGNI_APPROVER_TOKEN`),
    a token the person makes in igni's window with `/programs`. igni forgets
    it when it quits.

    Local igni has no gateway, so `commands` and `me()` are not available.
    """

    reconnects = False

    def __init__(
        self,
        project_dir: str | Path = ".",
        *,
        url: str | None = None,
        token: str | None = None,
        approver_token: str | None = None,
    ) -> None:
        self.project_dir = Path(project_dir).expanduser().resolve()
        self._url = url
        self._token = token
        self._approver_token = approver_token or os.environ.get(APPROVER_TOKEN_ENV) or None
        self._standing: Standing = "unknown"

    @property
    def approves(self) -> bool:
        """Whether this connects with an approver token."""
        return self._approver_token is not None

    @property
    def standing(self) -> Standing:
        """What igni stands this connection as (`igni_client.access`).

        An approver with an approver token; with the lockfile's token a
        program; with no token at all igni's window (igni takes none only
        when started with `IGNI_DEV_NO_WS_TOKEN=1`). A `token` given by hand
        may be the window's token (the launch secret, or the one a backend
        started by hand prints) or the lockfile's, so igni decides.
        Before the lockfile is read, not known.
        """
        if self._approver_token is not None:
            return "approver"
        return self._standing

    def _stand(self, token: str | None, *, given: bool) -> None:
        if token is None:
            self._standing = "window"
        else:
            self._standing = "unknown" if given else "program"

    def _resolve(self) -> tuple[str, str | None]:
        if self._url is not None:
            self._stand(self._token, given=True)
            return self._url, self._approver_token or self._token
        lock = self.project_dir / ".igni" / "backend.lock"
        try:
            payload = BackendLock.model_validate_json(lock.read_text())
        except FileNotFoundError as exc:
            raise Unavailable(
                f"no igni is running for {self.project_dir} (no {lock}); "
                "open the project in igni, or pass url="
            ) from exc
        except (OSError, UnicodeDecodeError, ValidationError) as exc:
            raise Unavailable(f"{lock} is not an igni lockfile") from exc
        lockfile_token = payload.ws_token or None
        self._stand(lockfile_token or self._token, given=lockfile_token is None)
        token = self._approver_token or lockfile_token or self._token
        return f"ws://127.0.0.1:{payload.port}", token

    async def open(self) -> ClientConnection:
        url, token = self._resolve()
        protocols = [SUBPROTOCOL]
        if token:
            protocols.append(Subprotocol(f"{TOKEN_PROTOCOL_PREFIX}{token}"))
        try:
            return await connect(
                url,
                subprotocols=protocols,
                max_size=MAX_FRAME,
                compression=None,
                open_timeout=OPEN_TIMEOUT,
            )
        except InvalidStatus as exc:
            if exc.response.status_code == 403:
                # A local igni refuses with 403 for a missing or wrong token
                # (this client sends no Origin, the only other reason).
                if self._approver_token is not None:
                    raise AuthError(
                        f"igni at {url} refused the approver token: it was revoked, or "
                        "igni restarted since it was made; make a new one with /programs"
                    ) from exc
                raise AuthError(
                    f"igni at {url} refused the connection: its token was missing or wrong"
                ) from exc
            raise _refusal(exc, f"igni at {url}") from exc
        except (OSError, InvalidHandshake, TimeoutError) as exc:
            raise Unavailable(f"igni at {url} did not answer: {exc}") from exc

    async def aclose(self) -> None:
        return None

    def describe(self) -> str:
        return f"igni at {self._url or self.project_dir}"


class Fleet:
    """A producer's igni in Fleet, reached through the gateway.

    `url` is the gateway's public address. `auth` decides whose igni it
    is: a `Person`, an `App` or a `Space` — the gateway wakes that
    producer's VM and connects to the igni in it. A fresh token is asked
    of `auth` every time the socket opens. A person need not know the
    address: `await Fleet.from_server(server, auth=person)` asks igni
    server for it.

    `space` is the id of one of the person's further spaces, a cloud
    machine of theirs beside their default one; without it a person's
    `Fleet` is their default space. `CloudIgni.space(id)` makes one from
    igni server's list. The gateway opens a space for its owner alone:
    another person's, or an app's token, raises `NotAllowed`. A gateway
    older than people's spaces does not read `space` and connects to the
    default one.
    """

    reconnects = True
    #: What igni server said of the person's cloud igni, for a `Fleet` made by `from_server`.
    discovered: CloudIgni | None = None

    def __init__(
        self,
        url: str,
        *,
        auth: TokenSource,
        http: httpx.AsyncClient | None = None,
        space: str | None = None,
    ) -> None:
        if space is not None and not SPACE_ID.fullmatch(space):
            raise ValueError(f"{space!r} is not a space's id")
        parts = urlsplit(url.rstrip("/"))
        if parts.scheme not in ("http", "https", "ws", "wss"):
            raise ValueError("the gateway's URL is http(s):// or ws(s)://")
        secure = parts.scheme in ("https", "wss")
        self.base = urlunsplit(("https" if secure else "http", parts.netloc, parts.path, "", ""))
        self.connect_url = urlunsplit(
            (
                "wss" if secure else "ws",
                parts.netloc,
                self.in_space(f"{parts.path}/v1/connect", space),
                "",
                "",
            )
        )
        self.auth = auth
        #: The person's further space this reaches, or `None` for the producer `auth` names.
        self.space = space
        self._http = http or httpx.AsyncClient(timeout=httpx.Timeout(30.0, read=None))
        self._owns_http = http is None

    @classmethod
    async def from_server(
        cls,
        server: str,
        *,
        auth: TokenSource,
        http: httpx.AsyncClient | None = None,
        allow_http: bool | None = None,
        space: str | None = None,
    ) -> Fleet:
        """The person's igni in Fleet, its gateway found from igni server at `server`.

        igni server's `/v1/me/cloud` (`igni_client.cloud.discover`) names
        the gateway and says whether the person may use it. When they may
        not, this raises what connecting would: `GroupIsLocalOnly` for a
        group that runs igni only on the desktop, `NotSupported` for an igni
        server with no Fleet, `NotAllowed` for an inactive or unlicensed
        person. The gateway must be `https`; `allow_http=True` (or
        `IGNI_DEV_GATEWAY_INSECURE=1`) takes a plain-HTTP lab gateway.
        `http` serves igni server's calls and the gateway's both. `space` is
        the id of one of the person's spaces, their default one when left
        out (`CloudIgni.space`).
        """
        cloud = await discover(server, auth, http=http)
        if space is not None:
            return cloud.space(space, auth=auth, http=http, allow_http=allow_http)
        allowed = insecure_gateway_allowed() if allow_http is None else allow_http
        fleet = cls(checked_gateway(cloud, allow_http=allowed), auth=auth, http=http)
        fleet.discovered = cloud
        return fleet

    @staticmethod
    def in_space(path: str, space: str | None) -> str:
        """`path` naming `space` to the gateway, or as it is for the caller's own producer."""
        return path if space is None else f"{path}?{urlencode({'space': space})}"

    async def open(self, *, queue: bool = False) -> ClientConnection:
        """Open `/v1/connect`; `queue` offers `igni.queue.v1` too, to be told while the wake waits."""
        token = await self.auth.token()
        protocols = [SUBPROTOCOL, QUEUE_SUBPROTOCOL] if queue else [SUBPROTOCOL]
        try:
            return await connect(
                self.connect_url,
                additional_headers={"Authorization": f"Bearer {token}"},
                subprotocols=protocols,
                max_size=MAX_FRAME,
                compression=None,
                open_timeout=OPEN_TIMEOUT,
            )
        except InvalidStatus as exc:
            raise _refusal(exc, "the gateway") from exc
        except (OSError, InvalidHandshake, TimeoutError) as exc:
            raise Unavailable(f"the gateway at {self.base} did not answer: {exc}") from exc

    async def request(
        self,
        method: str,
        path: str,
        *,
        body: BaseModel | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> httpx.Response:
        """A call to the gateway's HTTP API, as this producer; `body` goes as JSON."""
        token = await self.auth.token()
        try:
            return await self._http.request(
                method,
                f"{self.base}{path}",
                headers=self._headers(token, headers),
                json=None if body is None else body.model_dump(),
            )
        except httpx.HTTPError as exc:
            raise Unavailable(f"the gateway at {self.base} did not answer: {exc}") from exc

    def stream(
        self,
        method: str,
        path: str,
        token: str,
        *,
        body: BaseModel | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> AbstractAsyncContextManager[httpx.Response]:
        """A streamed call to the gateway's HTTP API (the caller supplies the token)."""
        return self._http.stream(
            method,
            f"{self.base}{path}",
            headers=self._headers(token, headers),
            json=None if body is None else body.model_dump(),
        )

    @staticmethod
    def _headers(token: str, extra: Mapping[str, str] | None) -> dict[str, str]:
        """The bearer `token`, which headers the caller passes may override."""
        return {"Authorization": f"Bearer {token}", **(extra or {})}

    async def aclose(self) -> None:
        if self._owns_http:
            await self._http.aclose()

    def describe(self) -> str:
        where = f"igni in Fleet via {self.base}"
        return where if self.space is None else f"{where} (space {self.space})"

    @property
    def standing(self) -> Standing:
        """igni's window: igni on a Fleet VM takes no token and stands every connection so."""
        return "window"


def require_fleet(target: Target, what: str) -> Fleet:
    """`target` as a `Fleet`, or `NotSupported` naming what needed the gateway."""
    if isinstance(target, Fleet):
        return target
    raise NotSupported(f"{what} needs Fleet's gateway; {target.describe()} has none")
