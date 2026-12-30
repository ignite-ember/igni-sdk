// A person's spaces: listed by igni server, opened through the gateway with
// `space=<id>`. Everything a Fleet in a space does stays there or says it cannot.

import { afterEach, describe, expect, it } from "vitest";

import { Person } from "./auth/person.js";
import { IgniClient } from "./client.js";
import { CloudIgni, discover } from "./cloud.js";
import { GroupIsLocalOnly, NotAllowed, NotSupported } from "./errors.js";
import { Fleet } from "./targets.js";
import { FakeIgni, type FakeOptions } from "./testing/index.js";

const auth = new Person("t-ada");
const SPACES = [{ id: "sp-2", name: "Release work", profile: "Build box" }];
let fake: FakeIgni;

async function start(opts: FakeOptions = {}): Promise<CloudIgni> {
  fake = new FakeIgni({ spaces: SPACES, run: { chunks: ["PONG"] }, ...opts });
  await fake.start();
  return discover(fake.httpUrl, auth);
}

afterEach(() => fake?.close());

describe("CloudIgni.spaces()", () => {
  it("lists the person's spaces, their default one first", async () => {
    const cloud = await start();
    const [first, second] = cloud.spaces();
    expect(first.isDefault).toBe(true);
    expect(first.producer).toBe(cloud.producer);
    expect(second).toEqual({
      id: "sp-2",
      name: "Release work",
      isDefault: false,
      producer: "space:sp-2",
      profile: { id: "p-build box", name: "Build box" },
      profileNote: null,
      createdAt: "2026-01-01T00:00:00Z",
      lastUsedAt: null,
      extra: {},
    });
    expect(cloud.extra).toEqual({});
    cloud.spaces().pop();
    expect(cloud.spaces()).toHaveLength(2);
  });

  it("reads a space leniently and keeps what a newer server says of it", () => {
    const cloud = CloudIgni.read({ spaces: [{ id: "sp-9", colour: "red", profile: "big" }, "junk", { name: "no id" }] });
    expect(cloud.spaces()).toHaveLength(1);
    expect(cloud.spaces()[0]).toMatchObject({ id: "sp-9", name: "", isDefault: false, profile: null, extra: { colour: "red" } });
  });

  it.each([{ spaces: null }, { cloudStatus: 404 }])("is empty from an igni server older than spaces (%o)", async (older) => {
    const cloud = await start(older);
    expect(cloud.spaces()).toEqual([]);
    expect(() => cloud.space("sp-2", { auth, allowHttp: true })).toThrow(NotSupported);
    const igni = await new IgniClient(await Fleet.fromServer(fake.httpUrl, { auth, allowHttp: true })).connect();
    expect((await (await igni.sessions.create()).ask("ping")).text).toBe("PONG");
    await igni.close();
    expect(fake.opened).toEqual([""]);
  });
});

describe("CloudIgni.space(id)", () => {
  it("runs a prompt in the person's second space", async () => {
    const cloud = await start();
    const fleet = cloud.space(cloud.spaces()[1].id, { auth, allowHttp: true });
    expect(fleet.discovered).toBe(cloud);
    const igni = await new IgniClient(fleet).connect();
    expect((await (await igni.sessions.create()).ask("ping")).text).toBe("PONG");
    await igni.close();
    expect(fake.opened).toEqual(["sp-2"]);
  });

  it("opens the default space with no space parameter", async () => {
    const cloud = await start();
    const fleet = cloud.space(cloud.spaces()[0].id, { auth, allowHttp: true });
    expect(fleet.space).toBeNull();
    expect(fleet.connectUrl.endsWith("/v1/connect")).toBe(true);
  });

  it("refuses a space igni server did not list, and what connecting would refuse", async () => {
    const cloud = await start();
    expect(() => cloud.space("sp-9", { auth, allowHttp: true })).toThrow(/lists no space "sp-9"/);
    expect(() => cloud.space("sp-2", { auth, allowHttp: false })).toThrow(/not https/);
    const local = CloudIgni.read({ cloud: "unavailable", reason: "group_local_only", mode: "local", spaces: [] });
    expect(() => local.space("sp-2", { auth })).toThrow(GroupIsLocalOnly);
  });

  it("is what Fleet.fromServer({ space }) returns", async () => {
    await start();
    expect((await Fleet.fromServer(fake.httpUrl, { auth, allowHttp: true, space: "sp-2" })).space).toBe("sp-2");
    await expect(Fleet.fromServer(fake.httpUrl, { auth, allowHttp: true, space: "sp-9" })).rejects.toThrow(NotAllowed);
  });
});

describe("a Fleet in a space", () => {
  it("opens the same space again after a drop", async () => {
    await start();
    const igni = await new IgniClient(new Fleet(fake.httpUrl, { auth, space: "sp-2" })).connect();
    fake.dropSockets();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await igni.sessions.create();
    await igni.close();
    expect(fake.opened).toEqual(["sp-2", "sp-2"]);
  });

  it("throws NotAllowed for a space that is not the person's", async () => {
    await start();
    await expect(new IgniClient(new Fleet(fake.httpUrl, { auth, space: "sp-9" })).connect()).rejects.toThrow(
      /you have no space by that id/,
    );
    await expect(new IgniClient(new Fleet(fake.httpUrl, { auth, space: "sp-9" })).signIn()).rejects.toThrow(NotAllowed);
    expect(fake.opened).toEqual([]);
  });

  it.each(["", "a/b", "a b", "a?b=c", "space:sp-2", "x".repeat(201), "sp-2\n"])("refuses %j as a space's id", (space) => {
    expect(() => new Fleet("https://gw.test", { auth, space })).toThrow(/not a space's id/);
  });

  it("escapes the id in the address", () => {
    const fleet = new Fleet("https://gw.test/fleet", { auth, space: "a+b=c@d" });
    expect(fleet.connectUrl).toBe("wss://gw.test/fleet/v1/connect?space=a%2Bb%3Dc%40d");
    expect(fleet.describe()).toBe("igni in Fleet via https://gw.test/fleet (space a+b=c@d)");
  });

  it("signs in that space's VM", async () => {
    await start();
    expect((await new IgniClient(new Fleet(fake.httpUrl, { auth, space: "sp-2" })).signIn()).producer).toBe("space:sp-2");
    await new IgniClient(new Fleet(fake.httpUrl, { auth })).signIn();
    expect(fake.signedInSpaces).toEqual(["sp-2", ""]);
  });

  it("does not pass the default space off as this one, and sends a command to its own VM", async () => {
    const sent: string[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sent.push(String(init.body));
      return new Response(JSON.stringify({ detail: "not your VM" }), { status: 403 });
    }) as unknown as typeof fetch;
    const igni = new IgniClient(new Fleet("https://gw.test", { auth, space: "sp-2", fetchImpl }));
    await expect(igni.me()).rejects.toThrow(NotSupported);
    expect(sent).toEqual([]);
    await expect((await igni.commands.run("ls")).wait()).rejects.toThrow(NotAllowed);
    expect(JSON.parse(sent[0]).producer).toEqual({ kind: "space", id: "sp-2" });
  });
});
