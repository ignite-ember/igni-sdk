"""How the fake routes a request: one `Route` per path, and the glue to two collaborators.

A `Route` names a path (exact, or a prefix), the method it takes (any,
when `None`), the token it needs (`RouteAuth`) and the bound method that
answers it. `AgentRoutes` and `VmProfileRoutes` adapt `FakeAgents` and
`FakeVmProfiles`, which answer from plain arguments, to a `RoutedCall`;
`KeepAwakeRoutes` answers the keep-awake windows, and `AppRoutes` is the
one that says which of an app's own paths a request names.
"""

from __future__ import annotations

from collections.abc import Callable
from enum import StrEnum

import httpx
from pydantic import BaseModel, ConfigDict

from igni_service.keep_awake import KeepAwakeRequest
from igni_service.testing_clients import FakeClientRegistry
from igni_service.testing_extensions import FakeExtensionStore
from igni_service.testing_items import FakeAgents
from igni_service.testing_keep_awake import FakeKeepAwake, FakeWindow
from igni_service.testing_vm_profiles import FakeVmProfiles
from igni_service.testing_wire import DetailError, RoutedCall, SeenRequest
from igni_service.urls import IgniPaths

Handler = Callable[[RoutedCall], httpx.Response]


class RouteAuth(StrEnum):
    """The token a route needs."""

    NONE = "none"
    SERVICE = "service"
    """A service token for one organisation."""
    SERVICE_ANY_ORG = "service_any_org"
    """A service token, for one organisation or for none (revocations, served)."""
    APP = "app"
    """An app's own token."""

    @property
    def is_service(self) -> bool:
        return self in (RouteAuth.SERVICE, RouteAuth.SERVICE_ANY_ORG)


class Route(BaseModel):
    """One path the fake serves, and what answers it."""

    model_config = ConfigDict(frozen=True, use_attribute_docstrings=True)

    path: str
    prefix: bool = False
    """Whether `path` is a prefix rather than the whole path."""
    method: str | None = None
    """The method it takes; `None` for any."""
    auth: RouteAuth = RouteAuth.NONE
    handler: Handler

    def serves(self, path: str) -> bool:
        return path.startswith(self.path) if self.prefix else path == self.path

    def takes(self, seen: SeenRequest) -> bool:
        return self.serves(seen.path) and self.method in (None, seen.method)


class AppPath(BaseModel):
    """`/v1/apps/{app_id}/{what}`."""

    model_config = ConfigDict(use_attribute_docstrings=True)

    app_id: str
    what: str

    @classmethod
    def parse(cls, path: str) -> AppPath | None:
        parts = path.removeprefix(f"{IgniPaths.APPS}/").split("/")
        if len(parts) != 2:
            return None
        return cls(app_id=parts[0], what=parts[1])


class KeepAwakePath(BaseModel):
    """`/v1/apps/{app_id}/keep-awake`, and the same for one of the app's spaces."""

    model_config = ConfigDict(use_attribute_docstrings=True)

    app_id: str
    """The app whose window this is."""
    external_id: str | None = None
    """The end user's id, when the path names one of the app's spaces."""

    @classmethod
    def parse(cls, path: str) -> KeepAwakePath | None:
        """The keep-awake path `path` names, or `None` when it names another.

        Args:
            path: The path a request was made to.
        """
        parts = path.removeprefix(f"{IgniPaths.APPS}/").split("/")
        if len(parts) == 2 and parts[1] == "keep-awake":
            return cls(app_id=parts[0])
        if len(parts) == 4 and parts[1] == "spaces" and parts[3] == "keep-awake":
            return cls(app_id=parts[0], external_id=parts[2])
        return None


class AgentRoutes:
    """The agent channel's routes (service-identity §15), for `FakeAgents`."""

    def __init__(self, agents: FakeAgents) -> None:
        self.agents = agents

    def event(self, call: RoutedCall) -> httpx.Response:
        return self.agents.event(call.seen.body, call.holder.client_id, call.holder.org_id)

    def item(self, call: RoutedCall) -> httpx.Response:
        return self.agents.item(call.seen.body, call.holder.client_id, call.holder.org_id)

    def upload(self, call: RoutedCall) -> httpx.Response:
        return self.agents.upload(
            client_id=call.holder.client_id,
            filename=call.seen.first("filename"),
            content_type=call.seen.headers.get("content-type", ""),
            data=call.seen.body,
        )

    def status(self, call: RoutedCall) -> httpx.Response:
        return self.agents.status(call.seen.path.rsplit("/", 1)[1], call.holder.client_id)


class KeepAwakeRoutes:
    """The keep-awake windows: an app's own VM, and one of its spaces'."""

    def __init__(self, keep_awake: FakeKeepAwake) -> None:
        self._keep_awake = keep_awake

    def window(self, call: RoutedCall, path: KeepAwakePath) -> httpx.Response:
        """The window `path` names, as the app that asked for it."""
        if path.app_id != call.holder.client_id:
            return DetailError(
                detail="Only the app itself holds its VM awake", status=403
            ).to_response()
        kind = "app" if path.external_id is None else "space"
        producer_id = (
            path.app_id if path.external_id is None else self._keep_awake.space_id(path.external_id)
        )
        if call.seen.method == "PUT":
            return self._hold(call, kind, producer_id)
        if call.seen.method == "GET":
            return self._read(kind, producer_id)
        if call.seen.method == "DELETE":
            return self._release(kind, producer_id)
        return DetailError.not_found().to_response()

    def _hold(self, call: RoutedCall, kind: str, producer_id: str) -> httpx.Response:
        wanted = call.seen.json_model(KeepAwakeRequest)
        if isinstance(wanted, DetailError):
            return wanted.to_response()
        window = self._keep_awake.hold(kind, producer_id, wanted.seconds)
        return httpx.Response(200, json=self._body(kind, producer_id, window))

    def _read(self, kind: str, producer_id: str) -> httpx.Response:
        window = self._keep_awake.until(kind, producer_id)
        if window is None:
            return DetailError.not_found().to_response()
        return httpx.Response(200, json=self._body(kind, producer_id, window))

    def _release(self, kind: str, producer_id: str) -> httpx.Response:
        self._keep_awake.release(kind, producer_id)
        return httpx.Response(204)

    def _body(self, kind: str, producer_id: str, window: FakeWindow) -> dict[str, object]:
        return {
            "producer": {"kind": kind, "id": producer_id},
            "keep_awake_until": window.until.isoformat().replace("+00:00", "Z"),
            "seconds": window.seconds,
        }


class AppRoutes:
    """`/v1/apps/{app_id}/...`: an app's own VM profile, and its keep-awake windows."""

    def __init__(self, vm: VmProfileRoutes, keep_awake: KeepAwakeRoutes) -> None:
        self._vm = vm
        self._keep_awake = keep_awake

    def app(self, call: RoutedCall) -> httpx.Response:
        """The app's own paths, as the app itself."""
        path = KeepAwakePath.parse(call.seen.path)
        if path is not None:
            return self._keep_awake.window(call, path)
        return self._vm.app(call)


class VmProfileRoutes:
    """VM profile routes (service-identity §12): a service's, and an app's own."""

    def __init__(
        self,
        vm_profiles: FakeVmProfiles,
        clients: FakeClientRegistry,
        extensions: FakeExtensionStore,
    ) -> None:
        self.vm_profiles = vm_profiles
        self.clients = clients
        self.extensions = extensions
        self._app_routes: dict[tuple[str, str], Handler] = {
            ("vm-profile-request", "PUT"): self._app_put,
            ("vm-profile-request", "GET"): self._app_get,
            ("vm-profile", "GET"): self._app_profile,
        }

    def service(self, call: RoutedCall) -> httpx.Response:
        """`GET /v1/service-vm-profile`: the request the service's extension makes."""
        holder = call.holder
        return self.vm_profiles.service(
            holder.org_id, holder.client_id, self.extensions.shipped(holder.client_id)
        )

    def app(self, call: RoutedCall) -> httpx.Response:
        """`/v1/apps/{app_id}/...`: only the app itself asks for its VM."""
        path = AppPath.parse(call.seen.path)
        if path is None:
            return DetailError.not_found().to_response()
        if path.app_id != call.holder.client_id:
            return DetailError(
                detail="Only the app itself asks for its VM", status=403
            ).to_response()
        handler = self._app_routes.get((path.what, call.seen.method))
        if handler is None:
            return DetailError.not_found().to_response()
        return handler(call)

    def _app_put(self, call: RoutedCall) -> httpx.Response:
        holder = call.holder
        client = self.clients.get(holder.client_id)
        name = client.client_name if client else holder.client_id
        return self.vm_profiles.app_put(holder.org_id, holder.client_id, name, call.seen.body)

    def _app_get(self, call: RoutedCall) -> httpx.Response:
        return self.vm_profiles.app_get(call.holder.org_id, call.holder.client_id)

    def _app_profile(self, call: RoutedCall) -> httpx.Response:
        return self.vm_profiles.app_profile(call.holder.org_id, call.holder.client_id)


__all__ = [
    "AgentRoutes",
    "AppPath",
    "AppRoutes",
    "KeepAwakePath",
    "KeepAwakeRoutes",
    "Route",
    "RouteAuth",
    "VmProfileRoutes",
]
