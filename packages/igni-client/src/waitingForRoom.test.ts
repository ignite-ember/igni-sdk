// Waiting for room in Fleet: `queued` frames, onQueued, QueueTimedOut, Retry-After
// and the old ways — against the fake gateway speaking the queue protocol with
// the contract's own examples (contracts/fleet-queue/).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Backoff } from "./backoff.js";
import { IgniClient } from "./client.js";
import type { CommandOutput, CommandQueued } from "./commands.js";
import { Connection } from "./connection.js";
import { QueueTimedOut, Unavailable } from "./errors.js";
import type { QueueState } from "./queue.js";
import { Fleet } from "./targets.js";
import { FakeIgni, QUEUE_TIMEOUT_REASON } from "./testing/fakeIgni.js";

const CONTRACT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..", "contracts", "fleet-queue");
const example = (name: string) => JSON.parse(readFileSync(join(CONTRACT, name), "utf-8")) as Record<string, unknown>;
const ORG = example("queued-frame.org_limit.example.json");
const APP = example("queued-frame.app_limit.example.json");
const MEMORY = example("queued-frame.memory.example.json");
const FAST = new Backoff({ attempts: 3, first: 0.01, most: 0.02 });
const NONE = new Backoff({ attempts: 0 });
const auth = { token: async () => "t-ada" };
const welcomeTimeout = Connection.WELCOME_TIMEOUT;

let fake: FakeIgni;
const fleet = () => new Fleet(fake.httpUrl, { auth });
const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) {
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe("waiting for room", () => {
  beforeEach(async () => {
    fake = new FakeIgni();
    await fake.start();
  });
  afterEach(async () => {
    Connection.WELCOME_TIMEOUT = welcomeTimeout;
    await fake.close();
  });

  it("offers the queue beside igni.v1 unless told not to, and is then turned away busy as before", async () => {
    await (await new IgniClient(fleet()).connect()).close();
    fake.holdNext([ORG], { count: 2 });
    const seen: QueueState[] = [];
    const igni = await new IgniClient(fleet(), { backoff: FAST, queue: false, onQueued: (s) => seen.push(s) }).connect();
    await igni.close();
    expect(fake.offered).toEqual([["igni.v1", "igni.queue.v1"], ["igni.v1"], ["igni.v1"], ["igni.v1"]]);
    expect(fake.connections).toBe(4);
    expect(seen).toEqual([]);
  });

  it("watches queued frames before welcome, and clears the state once welcomed", async () => {
    fake.holdNext([ORG, { ...ORG, position: 3 }, { ...ORG, position: 2 }, APP]);
    const seen: Array<[string, number]> = [];
    const current: Array<QueueState | null> = [];
    const igni = new IgniClient(fleet(), { backoff: NONE });
    igni.onQueued((state) => {
      seen.push([state.reason, state.position]);
      current.push(igni.queueState);
    });
    await igni.connect();
    expect(igni.queueState).toBeNull();
    await igni.close();
    expect(seen).toEqual([
      ["org_limit", 4],
      ["org_limit", 3],
      ["org_limit", 2],
      ["app_limit", 2],
    ]);
    expect(current.map((s) => s?.position)).toEqual([4, 3, 2, 2]);
    expect(fake.connections).toBe(1);
  });

  it("tells onQueued each change once", async () => {
    fake.holdNext([ORG, ORG, { ...ORG, position: 3 }, { ...ORG, position: 3 }, ORG]);
    const seen: number[] = [];
    const igni = await new IgniClient(fleet(), { onQueued: (s) => seen.push(s.position) }).connect();
    await igni.close();
    expect(seen).toEqual([4, 3, 4]);
  });

  it("gives welcome more time with each queued frame", async () => {
    Connection.WELCOME_TIMEOUT = 0.4;
    fake.holdNext(Array(5).fill(ORG), { gapMs: 150 });
    const igni = await new IgniClient(fleet(), { backoff: NONE }).connect();
    expect(igni.clientId).toBe("c-1");
    await igni.close();
  });

  it("still times out when the gateway goes quiet", async () => {
    Connection.WELCOME_TIMEOUT = 0.3;
    fake.holdNext([ORG, ORG], { gapMs: 1000 });
    const igni = new IgniClient(fleet(), { backoff: NONE });
    const error = await igni.connect().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Unavailable);
    expect(error).not.toBeInstanceOf(QueueTimedOut);
    expect(String(error)).toMatch(/did not say welcome/);
    await igni.close();
  });

  it("fails for good on a queue timeout, saying where the wake stood", async () => {
    fake.holdNext([ORG, { ...ORG, position: 2 }], { ends: "timeout" });
    const igni = new IgniClient(fleet(), { backoff: FAST });
    const error = (await igni.connect().catch((e: unknown) => e)) as QueueTimedOut;
    expect(error).toBeInstanceOf(QueueTimedOut);
    expect(error).toBeInstanceOf(Unavailable);
    expect(error.message).toMatch(/queue_timeout/);
    expect(error.state?.position).toBe(2);
    expect(error.queue).toBe(error.state);
    expect(fake.connections).toBe(1);
    expect(igni.queueState).toBeNull();
    await igni.close();
  });

  it("has no state for a queue timeout with no frame", async () => {
    fake.holdNext([], { ends: "timeout" });
    const igni = new IgniClient(fleet(), { backoff: FAST });
    const error = (await igni.connect().catch((e: unknown) => e)) as QueueTimedOut;
    expect(error).toBeInstanceOf(QueueTimedOut);
    expect(error.state).toBeNull();
    await igni.close();
  });

  it("is requeued while igni moves, then welcomed again, and the frames never reach events", async () => {
    const seen: Array<[string, number | null]> = [];
    const igni = await new IgniClient(fleet(), { onQueued: (s) => seen.push([s.reason, s.eta_s]) }).connect();
    const events = igni.events();
    const first = events.next();
    fake.requeue([MEMORY, { ...MEMORY, eta_s: 10 }]);
    fake.broadcast({ type: "push_notification", channel: "after", payload: {} });
    expect((await first).value?.type).toBe("push_notification");
    await events.return(undefined);
    await until(() => igni.clientId === "c-requeued");
    expect(igni.clientId).toBe("c-requeued");
    expect(igni.queueState).toBeNull();
    expect(seen).toEqual([
      ["memory", 30],
      ["memory", 10],
    ]);
    await igni.close();
  });

  it("fails the client on a queue timeout while reconnecting", async () => {
    const igni = await new IgniClient(fleet(), { backoff: FAST }).connect();
    fake.holdNext([APP], { ends: "timeout" });
    for (const ws of fake.sockets) {
      ws.close(1011, "igni keeps going away");
    }
    await until(() => fake.connections >= 2);
    const error = (await igni.sessions.create().catch((e: unknown) => e)) as QueueTimedOut;
    expect(error).toBeInstanceOf(QueueTimedOut);
    expect(error.state?.reason).toBe("app_limit");
    expect(fake.connections).toBe(2);
    await igni.close();
  });

  it("fails a request made while the new socket waits for room as soon as it times out", async () => {
    const igni = await new IgniClient(fleet(), { backoff: FAST }).connect();
    fake.holdNext([APP, APP], { ends: "timeout", gapMs: 300 });
    for (const ws of fake.sockets) {
      ws.close(1011, "igni keeps going away");
    }
    await until(() => fake.offered.length >= 2);
    const error = (await igni.sessions.create().catch((e: unknown) => e)) as QueueTimedOut;
    expect(error).toBeInstanceOf(QueueTimedOut);
    expect(error.state?.reason).toBe("app_limit");
    expect(fake.connections).toBe(2);
    await igni.close();
  });

  it("sends a call made while a busy handshake is retried once the gateway lets it in", async () => {
    fake.answerBusy("/v1/connect", example("busy-503.example.json"), { retryAfter: 1 });
    const igni = new IgniClient(fleet(), { backoff: FAST });
    const connecting = igni.connect();
    const created = igni.sessions.create();
    await connecting;
    expect((await created).id).toMatch(/^s-/);
    await igni.close();
  });

  it("sends a call made while a busy socket is retried once the gateway lets it in", async () => {
    fake.holdNext([ORG]);
    const igni = new IgniClient(fleet(), { backoff: FAST, queue: false });
    const connecting = igni.connect();
    const created = igni.sessions.create();
    await connecting;
    expect((await created).id).toMatch(/^s-/);
    await igni.close();
  });

  it("fails for good on a queue timeout on an open socket", async () => {
    const igni = await new IgniClient(fleet(), { backoff: FAST }).connect();
    fake.broadcast(MEMORY);
    for (const ws of fake.sockets) {
      ws.close(1013, QUEUE_TIMEOUT_REASON);
    }
    await new Promise((r) => setTimeout(r, 100));
    const error = (await igni.sessions.create().catch((e: unknown) => e)) as QueueTimedOut;
    expect(error).toBeInstanceOf(QueueTimedOut);
    expect(error.state?.reason).toBe("memory");
    expect(fake.connections).toBe(1);
    await igni.close();
  });

  it("waits no sooner than Retry-After after a busy handshake", async () => {
    fake.answerBusy("/v1/connect", example("busy-503.example.json"), { retryAfter: 1 });
    const started = performance.now();
    const igni = await new IgniClient(fleet(), { backoff: FAST }).connect();
    expect(performance.now() - started).toBeGreaterThanOrEqual(1000);
    await igni.close();
  });

  it("says where the wake stood and how long to wait after a busy handshake", async () => {
    fake.answerBusy("/v1/connect", example("busy-503.example.json"), { retryAfter: 7 });
    const igni = new IgniClient(fleet(), { backoff: NONE });
    const error = (await igni.connect().catch((e: unknown) => e)) as Unavailable;
    expect(error).toBeInstanceOf(Unavailable);
    expect(error.message).toMatch(/503/);
    expect(error.retryAfter).toBe(7);
    expect(error.queue).toMatchObject({ reason: "org_limit", position: 4 });
    await igni.close();
  });

  it("says where the wake stood and how long to wait after a busy sign-in", async () => {
    fake.answerBusy("/v1/sign-in", example("busy-503.example.json"), { retryAfter: 12 });
    fake.answerBusy("/v1/sign-in", example("busy-503.unqueued.example.json"));
    const igni = new IgniClient(fleet());
    const queued = (await igni.signIn().catch((e: unknown) => e)) as Unavailable;
    const unqueued = (await igni.signIn().catch((e: unknown) => e)) as Unavailable;
    expect(queued).toBeInstanceOf(Unavailable);
    expect(queued.retryAfter).toBe(12);
    expect(queued.queue?.eta_s).toBe(120);
    expect([unqueued.retryAfter, unqueued.queue]).toEqual([5, null]);
    expect((await igni.signIn()).ready).toBe(true);
  });

  it("brings a command's queued lines into its output", async () => {
    const line = example("command-queued-line.example.json");
    await fake.close();
    fake = new FakeIgni({
      commandLines: [
        { command: { command_id: "cmd-1", state: "running" } },
        line,
        { queued: { ...(line.queued as object), position: 1 } },
        { queued: { reason: "org_limit" } },
        { woken: { how: "cold", node: "n1" } },
        { stream: "stdout", data_b64: Buffer.from("hi\n").toString("base64") },
        { done: true, exit_code: 0, duration_ms: 5 },
      ],
    });
    await fake.start();
    const igni = new IgniClient(fleet());
    const run = await igni.commands.run("ls");
    const items: Array<CommandOutput | CommandQueued> = [];
    for await (const item of run) {
      items.push(item);
    }
    const queued = items.filter((i): i is CommandQueued => "queue" in i);
    expect(queued.map((q) => q.queue.position)).toEqual([3, 1]);
    expect(queued.every((q) => q.text === "" && q.stream === "queued" && q.data.length === 0)).toBe(true);
    expect(items.filter((i) => !("queue" in i)).map((i) => i.text)).toEqual(["hi\n"]);
    expect(run.queueState?.position).toBe(1);
    expect(run.stdout).toBe("hi\n");
    expect(run.finished?.ok).toBe(true);
  });

  it("says /v1/me's VM is queued and where", async () => {
    await fake.close();
    fake = new FakeIgni({ me: example("me-queued.example.json") });
    await fake.start();
    const me = await new IgniClient(fleet()).me();
    expect(me.vm?.state).toBe("queued");
    expect(me.vm?.queue).toEqual({
      reason: "org_limit",
      blocked_by: [],
      position: 4,
      limit: null,
      running: null,
      priority: null,
      since: "2026-12-07T09:58:00Z",
      eta_s: null,
      max_wait_s: null,
      detail: null,
    });
  });

  it("keeps going when an onQueued callback throws", async () => {
    fake.holdNext([ORG, APP]);
    let told = 0;
    const igni = await new IgniClient(fleet(), {
      onQueued: () => {
        told += 1;
        throw new Error("the display is gone");
      },
    }).connect();
    expect(igni.clientId).toBe("c-1");
    expect(told).toBe(2);
    await igni.close();
  });

  it("gives welcome more time for a queued frame it cannot read, and tells no one", async () => {
    Connection.WELCOME_TIMEOUT = 0.4;
    fake.holdNext(Array(4).fill({ type: "queued", v: 1, reason: "org_limit" }), { gapMs: 150 });
    const seen: QueueState[] = [];
    const igni = await new IgniClient(fleet(), { backoff: NONE, onQueued: (s) => seen.push(s) }).connect();
    expect(seen).toEqual([]);
    await igni.close();
  });
});
