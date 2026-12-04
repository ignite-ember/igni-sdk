"""An app sets, lists and deletes the secrets of each of its spaces.

The ABB QA pilot writes a credentials file into every space, because there
was no other way to give a space's agents a test account. A space now holds
named secrets the app sets through igni server; the space's VM gets them as
environment variables in its agents' shell commands. igni server never
answers a value back, so the SDK lists names only.
"""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest

from igni_client import App, NotAllowed, SecretName, SpaceSecrets
from tests.test_auth_and_commands import IgniServer


class SecretsRoute:
    """igni server's secrets routes of one app's spaces, keeping what they were sent."""

    def __init__(self) -> None:
        self.held: dict[str, dict[str, str]] = {}
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.headers.get("Authorization") != "Bearer app:app-bot":
            return httpx.Response(401)
        parts = request.url.path.split("/")
        # /v1/apps/{app}/spaces/{external_id}/secrets[/{name}]
        space, names = parts[5], self.held.setdefault(parts[5], {})
        name = parts[7] if len(parts) > 7 else ""
        if request.method == "PUT":
            if name == "PATH":
                return httpx.Response(422, json={"detail": "PATH is reserved"})
            names[name] = json.loads(request.content)["value"]
            return httpx.Response(204)
        if request.method == "DELETE":
            return httpx.Response(204 if names.pop(name, None) is not None else 404)
        assert space
        return httpx.Response(
            200,
            json={"secrets": [{"name": n, "updated_at": "2026-12-04T12:00:00Z"} for n in names]},
        )


@pytest.fixture
def route() -> SecretsRoute:
    return SecretsRoute()


@pytest.fixture
def app(tmp_path: Path, route: SecretsRoute) -> App:
    server = IgniServer()

    def answer(request: httpx.Request) -> httpx.Response:
        return route(request) if "/secrets" in request.url.path else server(request)

    http = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    app = App(
        "app-bot",
        server="http://igni.test",
        key_file=App.generate_key(tmp_path / "k.pem"),
        http=http,
    )
    server.jwks = app.public_jwks()
    return app


async def test_a_secret_is_set_with_its_value_in_the_body(app: App, route: SecretsRoute) -> None:
    await app.spaces.secrets("commit-1a2b").set("QA_PASSWORD", "hunter2")

    put = route.requests[-1]
    assert (put.method, put.url.path) == (
        "PUT",
        "/v1/apps/app-bot/spaces/commit-1a2b/secrets/QA_PASSWORD",
    )
    assert json.loads(put.content) == {"value": "hunter2"}
    assert "hunter2" not in str(put.url)
    assert route.held["commit-1a2b"] == {"QA_PASSWORD": "hunter2"}


async def test_the_names_are_listed_never_the_values(app: App) -> None:
    secrets = app.spaces.secrets("commit-1a2b")
    await secrets.set("BASE_URL", "https://qa.example.test")
    await secrets.set("QA_USER", "tester")

    listed = await secrets.list()

    assert [s.name for s in listed] == ["BASE_URL", "QA_USER"]
    assert all(isinstance(s, SecretName) and not hasattr(s, "value") for s in listed)


async def test_a_secret_is_deleted_and_deleting_one_it_lacks_is_quiet(
    app: App, route: SecretsRoute
) -> None:
    secrets = app.spaces.secrets("commit-1a2b")
    await secrets.set("QA_USER", "tester")

    await secrets.delete("QA_USER")
    await secrets.delete("QA_USER")

    assert route.held["commit-1a2b"] == {}


async def test_a_refusal_says_what_igni_server_said(app: App) -> None:
    with pytest.raises(NotAllowed, match="reserved"):
        await app.spaces.secrets("commit-1a2b").set("PATH", "/usr/local/bin")


@pytest.mark.parametrize("name", ["qa_user", "1ST", "QA-USER", "", "A" * 129])
async def test_a_name_that_is_no_variable_is_refused_before_asking(
    app: App, route: SecretsRoute, name: str
) -> None:
    with pytest.raises(ValueError, match="environment variable"):
        await app.spaces.secrets("commit-1a2b").set(name, "x")
    assert route.requests == []


async def test_an_empty_value_is_refused_before_asking(app: App, route: SecretsRoute) -> None:
    with pytest.raises(ValueError, match="not empty"):
        await app.spaces.secrets("commit-1a2b").set("QA_USER", "")
    assert route.requests == []


def test_a_space_id_with_a_slash_is_refused(app: App) -> None:
    with pytest.raises(ValueError, match="without '/'"):
        app.spaces.secrets("a/b")


def test_it_is_part_of_the_public_surface() -> None:
    assert SpaceSecrets.__module__ == "igni_client.auth.space_secrets"
