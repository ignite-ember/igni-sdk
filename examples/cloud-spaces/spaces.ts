// List your spaces, and run a prompt in one: spaces.ts <igni server> [<space> <prompt>]

import { IgniClient, Person, discover } from "@ignite-ember/igni-client";

async function main(server: string, name = "", prompt = ""): Promise<void> {
  const person = Person.fromCli(); // the session `igni login` stored
  const cloud = await discover(server, person);
  for (const space of cloud.spaces()) {
    const profile = space.profile ? ` (${space.profile.name})` : "";
    console.log(`${space.isDefault ? "*" : " "} ${space.name}${profile}`);
  }
  if (!name) {
    return;
  }

  const chosen = cloud.spaces().find((space) => space.name === name);
  if (!chosen) {
    throw new Error(`you have no space called ${name}`);
  }
  const igni = await new IgniClient(cloud.space(chosen.id, { auth: person })).connect();
  try {
    const session = await igni.sessions.create();
    console.log(`\n${(await session.ask(prompt, { approve: false })).text}`);
  } finally {
    await igni.close();
  }
}

const args = process.argv.slice(2);
if (args.length !== 1 && args.length !== 3) {
  console.error("usage: spaces.ts <igni server> [<space> <prompt>]");
  process.exit(2);
}
await main(args[0], args[1], args[2]);
