"""A person's spaces: listed by igni server, opened through the gateway with `space=<id>`.

A person may keep several cloud machines. `CloudIgni.spaces()` lists them,
`CloudIgni.space(id)` is the `Fleet` that reaches one, and everything that
`Fleet` does stays in that space or says that it cannot: nothing meant for
one machine may land on another.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import httpx
import pytest

from igni_client import (
    CloudIgni,
    Fleet,
    GroupIsLocalOnly,
    IgniClient,
    NotAllowed,
    NotSupported,
    Person,
    PersonSpace,
    discover,
)
from igni_client.testing import FakeGateway, FakeIgni, PlayedCommand, Steps

ADA, BOB = "person:u-ada", "person:u-bob"
TOKENS = {"t-ada": ADA, "t-bob": BOB, "t-bot": "app:bot"}


def fake_igni() -> FakeIgni:
    """Ada's igni, with a further space `sp-2` of hers."""
    fake = FakeIgni(gateway=FakeGateway(TOKENS))
    fake.runs.script = lambda text: Steps.answer(f"you said {text}")
    fake.add_space(ADA, "sp-2", name="Release work", profile="Build box")
    return fake


def gateway_of(fake: FakeIgni) -> FakeGateway:
    assert fake.gateway is not None
    return fake.gateway


async def ask_server(fake: FakeIgni, person: Person | None = None) -> CloudIgni:
    return await discover(fake.server_url, person or Person("t-ada"), http=fake.server_http())


# ── Listing ──


async def test_a_person_s_spaces_are_listed_their_default_one_first() -> None:
    async with fake_igni() as fake:
        cloud = await ask_server(fake)
    default, further = cloud.spaces()
    assert (default.is_default, default.producer) == (True, cloud.producer)
    assert (further.id, further.name, further.is_default, further.producer) == (
        "sp-2",
        "Release work",
        False,
        "space:sp-2",
    )
    assert further.profile is not None and further.profile.name == "Build box"
    assert (further.profile_note, further.last_used_at) == (None, None)
    assert further.created_at == datetime(2026, 1, 1, tzinfo=UTC)


async def test_each_person_is_listed_their_own_spaces_only() -> None:
    async with fake_igni() as fake:
        assert [s.producer for s in (await ask_server(fake, Person("t-bob"))).spaces()] == [BOB]


async def test_the_list_handed_out_is_the_caller_s_to_change() -> None:
    async with fake_igni() as fake:
        cloud = await ask_server(fake)
    cloud.spaces().clear()
    assert len(cloud.spaces()) == 2


def test_a_space_keeps_what_a_newer_server_says_of_it() -> None:
    space = PersonSpace.model_validate({"id": "sp-9", "colour": "red"})
    assert space.model_extra == {"colour": "red"}
    assert (space.is_default, space.profile) == (False, None)


@pytest.mark.parametrize("serves_cloud", [True, False])
async def test_an_igni_server_older_than_spaces_still_works(serves_cloud: bool) -> None:
    async with fake_igni() as fake:
        assert fake.server is not None
        fake.server.serves_cloud, fake.server.serves_spaces = serves_cloud, False
        cloud = await ask_server(fake)
        assert cloud.spaces() == []
        assert "spaces" not in cloud.model_dump()
        with pytest.raises(NotSupported, match="older than spaces"):
            cloud.space("sp-2", auth=Person("t-ada"), allow_http=True)
        fleet = await Fleet.from_server(
            fake.server_url, auth=Person("t-ada"), http=fake.server_http(), allow_http=True
        )
        async with IgniClient(fleet) as igni:
            assert str(await (await igni.sessions.create()).ask("hi")) == "you said hi"
        assert gateway_of(fake).opened == [ADA]


# ── Opening one ──


async def test_a_prompt_runs_in_the_person_s_second_space() -> None:
    async with fake_igni() as fake:
        cloud = await ask_server(fake)
        second = cloud.spaces()[1]
        fleet = cloud.space(second.id, auth=Person("t-ada"), allow_http=True)
        assert fleet.space == "sp-2"
        assert fleet.discovered is cloud
        async with IgniClient(fleet) as igni:
            assert str(await (await igni.sessions.create()).ask("hi")) == "you said hi"
        assert gateway_of(fake).opened == ["space:sp-2"]


async def test_the_default_space_is_opened_with_no_space_parameter() -> None:
    async with fake_igni() as fake:
        cloud = await ask_server(fake)
        fleet = cloud.space(cloud.spaces()[0].id, auth=Person("t-ada"), allow_http=True)
        assert fleet.space is None
        assert fleet.connect_url.endswith("/v1/connect")
        async with IgniClient(fleet):
            pass
        assert gateway_of(fake).opened == [ADA]


async def test_from_server_takes_a_space() -> None:
    async with fake_igni() as fake:

        async def fleet(**named: Any) -> Fleet:
            return await Fleet.from_server(
                fake.server_url,
                auth=Person("t-ada"),
                http=fake.server_http(),
                allow_http=True,
                **named,
            )

        assert (await fleet(space="sp-2")).space == "sp-2"
        assert (await fleet()).space is None
        with pytest.raises(NotAllowed, match="lists no space 'sp-9'"):
            await fleet(space="sp-9")


async def test_a_space_opened_again_after_a_drop_is_the_same_one() -> None:
    async with fake_igni() as fake:
        async with IgniClient(fake.fleet(Person("t-ada"), space="sp-2")) as igni:
            await fake.socket.drop(1011, "node lost")
            await igni.sessions.create()
        assert gateway_of(fake).opened == ["space:sp-2", "space:sp-2"]


@pytest.mark.parametrize("token", ["t-bob", "t-bot"])
async def test_the_gateway_opens_a_space_for_its_owner_alone(token: str) -> None:
    said = {"t-bob": "you have no space by that id", "t-bot": "only a person's session"}
    async with fake_igni() as fake:
        with pytest.raises(NotAllowed, match=said[token]):
            await IgniClient(fake.fleet(Person(token), space="sp-2")).connect()
        assert gateway_of(fake).opened == []


async def test_a_space_igni_server_did_not_list_is_refused_before_connecting() -> None:
    async with fake_igni() as fake:
        cloud = await ask_server(fake)
        with pytest.raises(NotAllowed, match="lists no space 'sp-9'"):
            cloud.space("sp-9", auth=Person("t-ada"), allow_http=True)


async def test_a_space_raises_what_connecting_would() -> None:
    async with fake_igni() as fake:
        cloud = await ask_server(fake)
        with pytest.raises(NotAllowed, match="not https"):
            cloud.space("sp-2", auth=Person("t-ada"), allow_http=False)
        await fake.set_mode("local")
        with pytest.raises(GroupIsLocalOnly):
            (await ask_server(fake)).space("sp-2", auth=Person("t-ada"), allow_http=True)


# ── Naming one to the gateway ──


@pytest.mark.parametrize("space", ["", "a/b", "a b", "a?b=c", "space:sp-2", "x" * 201, "sp-2\n"])
def test_what_is_no_space_id_is_refused(space: str) -> None:
    with pytest.raises(ValueError, match="not a space's id"):
        Fleet("https://gw.test", auth=Person("t"), space=space)


def test_a_space_id_is_escaped_in_the_address() -> None:
    fleet = Fleet("https://gw.test/fleet", auth=Person("t"), space="a+b=c@d")
    assert fleet.connect_url == "wss://gw.test/fleet/v1/connect?space=a%2Bb%3Dc%40d"
    assert fleet.describe() == "igni in Fleet via https://gw.test/fleet (space a+b=c@d)"


async def test_signing_in_signs_in_that_space_s_vm() -> None:
    async with fake_igni() as fake:
        signed = await IgniClient(fake.fleet(Person("t-ada"), space="sp-2")).sign_in()
        assert (signed.producer, signed.ready) == ("space:sp-2", True)
        await IgniClient(fake.fleet(Person("t-ada"))).sign_in()
        assert gateway_of(fake).signed_in == ["space:sp-2", ADA]
        with pytest.raises(NotAllowed, match="no space by that id"):
            await IgniClient(fake.fleet(Person("t-bob"), space="sp-2")).sign_in()


# ── What the gateway does not do for a space ──


async def test_me_does_not_pass_the_default_space_off_as_this_one() -> None:
    async with fake_igni() as fake:
        with pytest.raises(NotSupported, match="default space"):
            await IgniClient(fake.fleet(Person("t-ada"), space="sp-2")).me()


async def test_a_command_is_for_the_space_s_own_vm_never_the_default_one() -> None:
    async with fake_igni() as fake:
        gateway = gateway_of(fake)
        gateway.commands["ls"] = PlayedCommand(stdout="wrong machine\n")
        igni = IgniClient(fake.fleet(Person("t-ada"), space="sp-2"))
        with pytest.raises(NotAllowed):
            await (await igni.commands.run("ls")).wait()
        [asked] = gateway.commands_run
        assert (asked.producer.kind, asked.producer.id) == ("space", "sp-2")


# ── The fake ──


@pytest.mark.parametrize(
    ("token", "query", "status", "error"),
    [
        ("t-ada", "space=", 400, "bad_space"),
        ("t-ada", "space=a%2Fb", 400, "bad_space"),
        ("t-ada", "space=sp-9", 403, "not_your_space"),
        ("t-bob", "space=sp-2", 403, "not_your_space"),
    ],
)
async def test_the_fake_refuses_a_space_as_the_gateway_does(
    token: str, query: str, status: int, error: str
) -> None:
    async with fake_igni() as fake:
        async with httpx.AsyncClient(transport=gateway_of(fake).transport()) as http:
            answer = await http.post(
                f"http://gw.test/v1/sign-in?{query}", headers={"Authorization": f"Bearer {token}"}
            )
        assert (answer.status_code, answer.json()["error"]) == (status, error)
