"""People, asked of igni's directory.

A service stores no user rows. Who the *caller* is arrives in their token
(`Person`); everybody else — a colleague to mention, a document's owner,
the people a notification names — is asked of igni's directory, with a
service token for the organisation the question is about. The
organisation is never a parameter igni reads: a token for one
organisation answers for that one, so nothing here can ask about anybody
outside it.

`resolve` is the hot call, so its answers are kept thirty seconds per
organisation: long enough that a room of people joining is one round
trip, short enough that a changed name shows soon. It is not an
authorisation cache.
"""

from __future__ import annotations

from urllib.parse import quote

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from igni_service.clock import Clock
from igni_service.errors import DirectoryCannotPage, IgniUnavailable
from igni_service.service_tokens import ServiceTokens
from igni_service.urls import IgniPaths


class Member(BaseModel):
    """One member of an organisation, present or former, as the directory describes them."""

    model_config = ConfigDict(frozen=True, use_attribute_docstrings=True)

    user_id: str
    """The member's igni user id: what a `Person.user_id` is."""
    email: str = ""
    """Their email address."""
    name: str = ""
    """Their display name; may be empty."""
    role: str = "member"
    """`admin` or `member`."""
    status: str = "active"
    """`active`, or `deactivated` for somebody who has left."""
    super_admin: bool = False
    """Whether they are a super admin of the igni deployment."""

    @property
    def is_active(self) -> bool:
        """Whether they are still a member (`status == "active"`)."""
        return self.status == "active"

    @property
    def display_name(self) -> str:
        """Their name, or their email address when they have no name."""
        return self.name or self.email


class Members(BaseModel):
    model_config = ConfigDict(use_attribute_docstrings=True)
    people: list[Member] = Field(default_factory=list)


class Organisation(BaseModel):
    """The organisation a token names."""

    model_config = ConfigDict(frozen=True, use_attribute_docstrings=True)

    org_id: str
    """The organisation's id: what `Person.org_id` is."""
    name: str = ""
    """Its display name."""
    slug: str = ""
    """Its short name, unique in the deployment."""
    tenant_number: int = 0
    """Derive per-organisation databases and index names from this."""
    domains: list[str] = Field(default_factory=list)
    """The email domains it owns."""


class DirectoryApp(BaseModel):
    """An app the organisation has, as the directory describes it."""

    model_config = ConfigDict(frozen=True, use_attribute_docstrings=True)

    app_id: str
    """The app's id."""
    name: str = ""
    """Its display name."""
    enabled: bool = True
    """Whether the app is enabled for the organisation."""


class DirectoryApps(BaseModel):
    model_config = ConfigDict(use_attribute_docstrings=True)
    apps: list[DirectoryApp] = Field(default_factory=list)


class ResolveRequest(BaseModel):
    model_config = ConfigDict(use_attribute_docstrings=True)
    identities: list[str]


class CachedMember(BaseModel):
    model_config = ConfigDict(use_attribute_docstrings=True)
    stamped: float
    member: Member


class DirectoryClient:
    """igni's directory for every organisation, with the `resolve` cache.

    Args:
        tokens: This service's own tokens for igni: the directory is asked with
            the token of the organisation asked about.
        clock: The clock the cache's age is read from; the real clock when left out.
    """

    TTL = 30.0
    """How long a resolved member is reused, in seconds."""
    MAX_PEOPLE = 500
    """The most igni answers in one call."""

    def __init__(self, tokens: ServiceTokens, *, clock: Clock | None = None) -> None:
        self._tokens = tokens
        self._clock = clock or Clock()
        #: `(org_id, identity casefolded)` → cached member.
        self._cache: dict[tuple[str, str], CachedMember] = {}

    def forget(self) -> None:
        self._cache.clear()

    async def organisation(self, org_id: str) -> Organisation:
        """The organisation igni holds, as it names it.

        Args:
            org_id: The organisation asked about: the call is made with this
                service's token for it.
        """
        response = await self._tokens.request(
            "GET", f"{IgniPaths.DIRECTORY}/organisation", org_id=org_id
        )
        return self._parsed(response, Organisation)

    async def members(
        self,
        org_id: str,
        *,
        query: str = "",
        limit: int = 100,
        include_former: bool = False,
        role: str = "",
        after: str = "",
    ) -> list[Member]:
        """The members of the organisation, as igni's directory has them, in address order.

        Args:
            org_id: The organisation whose members are asked for: the call is
                made with this service's token for it.
            query: Text to match at the start of a member's address or name,
                in any case; empty matches everybody.
            limit: How many members to ask for at most; between 1 and 500.
            include_former: Whether the members who have left are in the
                answer too.
            role: Only the members with this role; empty for every role.
            after: The last address of the previous page: the answer starts
                after it.
        """
        params: dict[str, str | int] = {
            "query": query,
            "limit": max(1, min(limit, self.MAX_PEOPLE)),
            "include_former": "true" if include_former else "false",
        }
        if role:
            params["role"] = role
        if after:
            params["after"] = after
        response = await self._tokens.request(
            "GET", f"{IgniPaths.DIRECTORY}/members", org_id=org_id, params=params
        )
        return self._parsed(response, Members).people

    async def every_member(
        self, org_id: str, *, role: str = "", include_former: bool = False
    ) -> list[Member]:
        """Every member of the organisation, however many, a page of 500 at a time.

        Raises `DirectoryCannotPage` when igni answers the same page again: an
        igni server older than paging, which would otherwise be read as a short list.

        Args:
            org_id: The organisation whose members are asked for.
            role: Only the members with this role; empty for every role.
            include_former: Whether the members who have left are in the
                answer too.
        """
        everyone: list[Member] = []
        after = ""
        while True:
            page = await self.members(
                org_id, limit=self.MAX_PEOPLE, include_former=include_former, role=role, after=after
            )
            if after and page and page[0].email.casefold() <= after.casefold():
                raise DirectoryCannotPage(
                    "igni's directory answered the same members again: update igni server to page it."
                )
            everyone += page
            if len(page) < self.MAX_PEOPLE:
                return everyone
            after = page[-1].email

    async def apps(self, org_id: str) -> list[DirectoryApp]:
        """The apps of the organisation, as igni's directory has them.

        Args:
            org_id: The organisation whose apps are asked for: the call is
                made with this service's token for it.
        """
        response = await self._tokens.request("GET", f"{IgniPaths.DIRECTORY}/apps", org_id=org_id)
        return self._parsed(response, DirectoryApps).apps

    async def person(self, org_id: str, user_id: str) -> Member | None:
        """One member, by their igni user id.

        Args:
            org_id: The organisation the member is asked about: the call is
                made with this service's token for it.
            user_id: The member's igni user id.
        """
        if not user_id.strip():
            return None
        response = await self._tokens.request(
            "GET", f"{IgniPaths.DIRECTORY}/people/{quote(user_id, safe='')}", org_id=org_id
        )
        if response.status_code == 404:
            return None
        member = self._parsed(response, Member)
        self._remember(org_id, member)
        return member

    async def resolve(self, org_id: str, identities: list[str]) -> dict[str, Member]:
        """User ids or addresses → present and former members.

        Keyed by every spelling a member answers to, casefolded: their
        user id and their address. An identity that is nobody in the
        organisation is simply absent.

        Args:
            org_id: The organisation the identities are asked about: the call
                is made with this service's token for it.
            identities: The user ids and addresses to look up; blanks are
                ignored, and one that names nobody is absent from the answer.
        """
        wanted = list(
            dict.fromkeys(value.strip() for value in identities if value and value.strip())
        )
        found: dict[str, Member] = {}
        missing: list[str] = []
        for identity in wanted:
            cached = self._fresh(org_id, identity)
            if cached is not None:
                self._file(found, cached)
            else:
                missing.append(identity)
        for start in range(0, len(missing), self.MAX_PEOPLE):
            batch = missing[start : start + self.MAX_PEOPLE]
            response = await self._tokens.request(
                "POST",
                f"{IgniPaths.DIRECTORY}/people/resolve",
                org_id=org_id,
                json=ResolveRequest(identities=batch).model_dump(),
            )
            for member in self._parsed(response, Members).people:
                self._remember(org_id, member)
                self._file(found, member)
        return found

    @staticmethod
    def _file(found: dict[str, Member], member: Member) -> None:
        for key in (member.user_id, member.email):
            if key:
                found[key.casefold()] = member

    def _fresh(self, org_id: str, identity: str) -> Member | None:
        key = (org_id, identity.casefold())
        entry = self._cache.get(key)
        if entry is None:
            return None
        if self._clock.monotonic() - entry.stamped > self.TTL:
            self._cache.pop(key, None)
            return None
        return entry.member

    def _remember(self, org_id: str, member: Member) -> None:
        entry = CachedMember(stamped=self._clock.monotonic(), member=member)
        for key in (member.user_id, member.email):
            if key:
                self._cache[(org_id, key.casefold())] = entry

    @staticmethod
    def _parsed[T: BaseModel](response: httpx.Response, model: type[T]) -> T:
        if response.status_code != 200:
            raise IgniUnavailable(f"igni's directory answered {response.status_code}")
        try:
            return model.model_validate(response.json())
        except (ValidationError, ValueError) as exc:
            raise IgniUnavailable("igni's directory answered with something else") from exc


class Directory:
    """igni's directory, for one organisation. What `host.directory` is.

    Args:
        client: The client igni's directory is asked through.
        org_id: The organisation this directory answers for.
    """

    def __init__(self, client: DirectoryClient, org_id: str) -> None:
        self._client = client
        self._org_id = org_id

    @property
    def org_id(self) -> str:
        """The organisation this directory answers for."""
        return self._org_id

    async def organisation(self) -> Organisation:
        """The organisation: name, slug, `tenant_number`, domains."""
        return await self._client.organisation(self._org_id)

    async def members(
        self,
        *,
        query: str = "",
        limit: int = 100,
        include_former: bool = False,
        role: str = "",
        after: str = "",
    ) -> list[Member]:
        """Prefix search on address or name, in address order; at most 500.

        Args:
            query: Text to match at the start of a member's address or name,
                in any case; empty matches everybody.
            limit: How many members to ask for at most; between 1 and 500.
            include_former: Whether the members who have left are in the
                answer too.
            role: Only the members with this role; empty for every role.
            after: The last address of the previous page: the answer starts
                after it.
        """
        return await self._client.members(
            self._org_id,
            query=query,
            limit=limit,
            include_former=include_former,
            role=role,
            after=after,
        )

    async def every_member(self, *, role: str = "", include_former: bool = False) -> list[Member]:
        """Every member, however many, a page at a time; `DirectoryCannotPage` from an igni that cannot page.

        Args:
            role: Only the members with this role; empty for every role.
            include_former: Whether the members who have left are in the
                answer too.
        """
        return await self._client.every_member(
            self._org_id, role=role, include_former=include_former
        )

    async def person(self, user_id: str) -> Member | None:
        """One person, present or former; `None` if they were never a member.

        Args:
            user_id: The member's igni user id.
        """
        return await self._client.person(self._org_id, user_id)

    async def resolve(self, identities: list[str]) -> dict[str, Member]:
        """User ids or addresses → members, keyed by casefolded id and address.

        Args:
            identities: The user ids and addresses to look up; blanks are
                ignored, and one that names nobody is absent from the answer.
        """
        return await self._client.resolve(self._org_id, identities)

    async def apps(self) -> list[DirectoryApp]:
        """The apps of this organisation.

        Returns:
            The apps, with their id, name and enabled status.
        """
        return await self._client.apps(self._org_id)
