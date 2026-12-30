"""List your spaces, and run a prompt in one: `spaces.py <igni server> [<space> <prompt>]`."""

import asyncio
import sys

from igni_client import IgniClient, Person, discover


async def main(server: str, name: str = "", prompt: str = "") -> None:
    person = Person.from_cli()  # the session `igni login` stored
    cloud = await discover(server, person)
    for space in cloud.spaces():
        profile = f" ({space.profile.name})" if space.profile else ""
        print(f"{'*' if space.is_default else ' '} {space.name}{profile}")
    if not name:
        return

    chosen = next((space for space in cloud.spaces() if space.name == name), None)
    if chosen is None:
        sys.exit(f"you have no space called {name}")
    async with IgniClient(cloud.space(chosen.id, auth=person)) as igni:
        session = await igni.sessions.create()
        print(f"\n{await session.ask(prompt, approve=False)}")


if __name__ == "__main__":
    if len(sys.argv) not in (2, 4):
        sys.exit(__doc__)
    asyncio.run(main(*sys.argv[1:]))
