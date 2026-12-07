// The TypeScript client reads Fleet's queue fixtures (contracts/fleet-queue/) as
// the Python client does: tests/data/queue-contract.parsed.json is what both
// produce, and tests/test_the_queue_contract.py holds the Python client to it.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { Backoff } from "./backoff.js";
import { Commands } from "./commands.js";
import { QUEUE_REASONS, busyQueue, knownReason, parseQueueState, retryAfter } from "./queue.js";
import type { QueueState } from "./queue.js";
import type { Fleet } from "./targets.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const CONTRACT = join(HERE, "..", "..", "..", "contracts", "fleet-queue");
const PARSED = join(HERE, "..", "tests", "data", "queue-contract.parsed.json");

/** The backoff cases both clients compute (tests/test_the_queue_contract.py's BACKOFF_CASES). */
const BACKOFF_CASES: Array<{ attempt: number; retryAfter: number | null; draws: number[]; jitter?: number }> = [
  { attempt: 0, retryAfter: null, draws: [0.0] },
  { attempt: 0, retryAfter: null, draws: [0.5] },
  { attempt: 2, retryAfter: null, draws: [0.999] },
  { attempt: 7, retryAfter: null, draws: [0.25] },
  { attempt: 1, retryAfter: 5, draws: [0.5, 0.0] },
  { attempt: 1, retryAfter: 5, draws: [0.5, 0.75] },
  { attempt: 4, retryAfter: 2, draws: [1.0, 1.0] },
  { attempt: 3, retryAfter: 60, draws: [0.1, 0.9], jitter: 0.5 },
];

const text = (name: string) => readFileSync(join(CONTRACT, name), "utf-8");
const load = (name: string) => JSON.parse(text(name)) as Record<string, unknown>;
const frames = () => readdirSync(CONTRACT).filter((n) => /^queued-frame\..+\.example\.json$/.test(n)).sort();

/** The fields both clients define, in Python's order (extras left out: there are none in the examples). */
function known(state: QueueState | null): Record<string, unknown> | null {
  if (state === null) {
    return null;
  }
  const { reason, blocked_by, position, limit, running, priority, since, eta_s, max_wait_s, detail } = state;
  return { reason, blocked_by, position, limit, running, priority, since, eta_s, max_wait_s, detail };
}

/** /v1/me read through `Commands.me()`, from a gateway answering `body`. */
async function me(body: unknown) {
  const fleet = {
    request: async () => new Response(JSON.stringify(body), { status: 200 }),
  } as unknown as Fleet;
  return new Commands(fleet).me();
}

async function parsed(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const name of frames()) {
    out[name] = known(parseQueueState(load(name)));
  }
  out["command-queued-line.example.json"] = known(parseQueueState(load("command-queued-line.example.json").queued));
  for (const name of ["me-queued.example.json", "me-queued.running.example.json"]) {
    const vm = (await me(load(name))).vm!;
    out[name] = { state: vm.state, signed_in: vm.signed_in, queue: known(vm.queue ?? null) };
  }
  for (const name of ["busy-503.example.json", "busy-503.unqueued.example.json"]) {
    out[name] = known(busyQueue(text(name)));
  }
  out.backoff = BACKOFF_CASES.map((c) => {
    const draws = [...c.draws];
    return new Backoff({ jitter: c.jitter ?? 0.2 }).delay(c.attempt, c.retryAfter, () => draws.shift()!);
  });
  return out;
}

describe("the queue contract", () => {
  it("is read to the same values the Python client reads", async () => {
    const expected = JSON.parse(readFileSync(PARSED, "utf-8")) as Record<string, unknown>;
    expect(await parsed()).toEqual(expected);
  });

  it.each(frames())("parses %s whole, type and v left out", (name) => {
    const frame = load(name);
    const state = parseQueueState(frame)!;
    const { type: _type, v: _v, ...rest } = frame;
    void _type;
    void _v;
    expect(state).toEqual(rest);
    expect(knownReason(state)).toBe(frame.reason);
  });

  it("names the four reasons the schema does", () => {
    const schema = load("queued-frame.schema.json") as { properties: { reason: { enum: string[] } } };
    expect([...QUEUE_REASONS]).toEqual(schema.properties.reason.enum);
  });

  it("keeps a newer reason and a field it does not know", () => {
    const state = parseQueueState({ ...load("queued-frame.org_limit.example.json"), reason: "gpu", shard: "eu-2" })!;
    expect(state.reason).toBe("gpu");
    expect(knownReason(state)).toBe("other");
    expect(state.shard).toBe("eu-2");
  });

  it("says nothing for a frame without a position or with a field of the wrong kind", () => {
    const memory = load("queued-frame.memory.example.json");
    const { position: _position, ...noPosition } = memory;
    void _position;
    expect(parseQueueState(noPosition)).toBeNull();
    expect(parseQueueState({ ...memory, eta_s: "soon" })).toBeNull();
    expect(parseQueueState({ ...memory, since: "yesterday" })).toBeNull();
    expect(parseQueueState({ ...memory, blocked_by: [1] })).toBeNull();
    expect(parseQueueState(null)).toBeNull();
    expect(parseQueueState([memory])).toBeNull();
  });

  it("keeps /v1/me's queued state, and a queue that does not parse is none", async () => {
    const queued = load("me-queued.example.json") as { vm: Record<string, unknown> };
    const broken = { ...queued, vm: { ...queued.vm, queue: { reason: "org_limit" } } };
    const kept = (await me(broken)).vm!;
    expect(kept.state).toBe("queued");
    expect(kept.queue).toBeUndefined();
    expect((await me(load("me-queued.running.example.json"))).vm!.queue).toBeUndefined();
  });

  it("reads a busy body's queue, and only a busy one's", () => {
    expect(busyQueue(text("busy-503.example.json"))).toMatchObject({ reason: "org_limit", position: 4, eta_s: 120, since: null });
    expect(busyQueue(text("busy-503.unqueued.example.json"))).toBeNull();
    expect(busyQueue('{"error": "refused", "queue": {"reason": "x", "position": 1}}')).toBeNull();
    expect(busyQueue("not json")).toBeNull();
  });

  it.each([
    ["5", 5],
    [" 60 ", 60],
    ["0", 0],
    ["2.5", 2.5],
    [null, null],
    ["", null],
    ["Wed, 21 Oct 2026 07:28:00 GMT", null],
    ["-3", null],
    ["nan", null],
    ["inf", null],
  ])("reads Retry-After %j as %j", (header, seconds) => {
    expect(retryAfter(header)).toBe(seconds);
  });
});

describe("the backoff", () => {
  /** A small seeded generator (mulberry32), for repeatable draws. */
  function seeded(seed: number): () => number {
    let a = seed;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it("keeps its jitter within bounds", () => {
    const draw = seeded(20261207);
    const backoff = new Backoff();
    for (let attempt = 0; attempt < 8; attempt++) {
      const base = Math.min(8, 0.5 * 2 ** attempt);
      for (let i = 0; i < 200; i++) {
        const wait = backoff.delay(attempt, null, draw);
        expect(wait).toBeGreaterThanOrEqual(base * 0.8);
        expect(wait).toBeLessThanOrEqual(base * 1.2);
        const withHeader = backoff.delay(attempt, 30, draw);
        expect(withHeader).toBeGreaterThanOrEqual(30);
        expect(withHeader).toBeLessThanOrEqual(Math.max(base * 1.2, 30) * 1.2);
      }
    }
  });

  it("gives the same waits for the same seed, and none spread without jitter", () => {
    const first = [...new Backoff().delays(seeded(3))];
    expect([...new Backoff().delays(seeded(3))]).toEqual(first);
    expect(new Set(first).size).toBe(5);
    expect([...new Backoff({ jitter: 0 }).delays()]).toEqual([0.5, 1, 2, 4, 8]);
    expect(new Backoff({ jitter: 0 }).delay(0, 7)).toBe(7);
  });

  it("refuses a jitter outside zero to one", () => {
    expect(() => new Backoff({ jitter: 1.5 })).toThrow(/jitter/);
  });
});
