import { afterEach, describe, expect, it } from "vitest";

import { IgniClient } from "./client.js";
import { ModeRefused } from "./errors.js";
import { relay, RelayRefused } from "./relay.js";
import { Local } from "./targets.js";
import { FakeIgni } from "./testing/fakeIgni.js";

let fake: FakeIgni;
let igni: IgniClient | null = null;

afterEach(async () => {
  await igni?.close();
  igni = null;
  fake?.close();
});

const state = (mode: string, allowed = ["default", "plan", "bypassPermissions", "dontAsk"], locked_by: string | null = null) => ({
  mode,
  label: mode,
  started_in: "default",
  allowed,
  locked_by,
});

async function start() {
  let mode = "default";
  fake = new FakeIgni({
    answers: {
      get_permission_mode: () => state(mode, ["default", "plan", "dontAsk"], "organisation"),
      set_permission_mode: (args: Record<string, unknown>) => {
        if (args.mode === "bypassPermissions") return { error: "Auto is not allowed by your organisation", code: "mode_refused" };
        mode = String(args.mode);
        return state(mode, ["default", "plan", "dontAsk"], "organisation");
      },
    },
  });
  await fake.start();
  igni = await new IgniClient(new Local({ url: fake.wsUrl })).connect();
  return igni.sessions.create();
}

describe("session.mode", () => {
  it("reads the mode, what the policy allows and who limits it", async () => {
    const session = await start();
    const read = await session.mode.get();
    expect(read).toMatchObject({ mode: "default", allowed: ["default", "plan", "dontAsk"], locked_by: "organisation" });
  });

  it("switches the mode", async () => {
    const session = await start();
    expect((await session.mode.set("dontAsk")).mode).toBe("dontAsk");
    expect(fake.calls.find((c) => c.method === "set_permission_mode")?.args).toEqual({ mode: "dontAsk" });
  });

  it("throws ModeRefused with igni's reason when the policy refuses a mode", async () => {
    const session = await start();
    const error = await session.mode.set("bypassPermissions").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModeRefused);
    expect((error as ModeRefused).detail).toContain("not allowed by your organisation");
  });
});

describe("the relay", () => {
  it("reads the mode for the page, and switches it only when the host lets the person", async () => {
    const session = await start();
    const sent: Record<string, unknown>[] = [];
    const locked = relay(session, { send: (e) => void sent.push(e) });
    expect(await locked.apply({ type: "get_mode" })).toMatchObject({ mode: "default" });
    await expect(locked.apply({ type: "set_mode", mode: "plan" })).rejects.toBeInstanceOf(RelayRefused);
    expect(fake.calls.some((c) => c.method === "set_permission_mode")).toBe(false);

    const asked: string[] = [];
    const open = relay(session, { send: (e) => void sent.push(e) }, { mayChangeMode: (m) => (asked.push(m), true) });
    expect(await open.apply({ type: "set_mode", mode: "plan" })).toMatchObject({ mode: "plan" });
    expect(asked).toEqual(["plan"]);
    expect(sent).toContainEqual({ type: "push_notification", channel: "permission_mode_changed", payload: { mode: "plan" } });
  });

  it("says igni's refusal of a mode in igni's words", async () => {
    const session = await start();
    const chat = relay(session, { send: () => {} }, { mayChangeMode: () => true });
    const error = await chat.apply({ type: "set_mode", mode: "bypassPermissions" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RelayRefused);
    expect((error as Error).message).toContain("not allowed by your organisation");
  });
});
