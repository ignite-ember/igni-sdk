// A run through Fleet's gateway outlives the token its socket was opened with
// (customer bug B1): a fresh token on the open socket keeps it, and a socket that
// dropped all the same is opened again under the run, which goes on.

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ApprovalRequested } from "./approvals.js";
import { AsyncQueue } from "./asyncQueue.js";
import { Backoff } from "./backoff.js";
import { IgniClient } from "./client.js";
import { Connection } from "./connection.js";
import { AuthError, RunInterrupted, Unavailable } from "./errors.js";
import { EXPIRES_IN_HEADER, expiresIn } from "./reauth.js";
import { Interruption, Resumption, Router, Suspension } from "./routing.js";
import { Run } from "./runs.js";
import type { StreamItem } from "./routing.js";
import type { Socket } from "./socket.js";
import { Fleet } from "./targets.js";
import { FakeIgni } from "./testing/fakeIgni.js";

const TOKENS = Array.from({ length: 20 }, (_, n) => `t-${n + 1}`);
const LIFETIME = 1;

/** An app's token source: a new token each time it is asked; `slow` delays every ask after the first. */
class Tokens {
  asked = 0;
  private readonly tokens: Array<string | Error>;
  constructor(tokens: Array<string | Error> = TOKENS, private readonly slow = 0) {
    this.tokens = [...tokens];
  }
  async token(): Promise<string> {
    this.asked += 1;
    if (this.asked > 1 && this.slow) {
      await new Promise((r) => setTimeout(r, this.slow * 1000));
    }
    const next = this.tokens.shift();
    if (next === undefined) {
      throw new Error("no more tokens");
    }
    if (next instanceof Error) {
      throw next;
    }
    return next;
  }
}

const approval = (n: number) => ({
  type: "run_paused",
  requirements: [{ requirement_id: `req-${n}`, tool_name: "shell", friendly_name: "shell" }],
});

let fake: FakeIgni;
const FAST = new Backoff({ first: 0.01, attempts: 8 });
const client = (auth: Tokens) => new IgniClient(new Fleet(fake.httpUrl, { auth }), { backoff: FAST });
const before = { reauthBefore: Connection.REAUTH_BEFORE, reauthRetry: Connection.REAUTH_RETRY };

describe("a socket outlives its token", () => {
  beforeEach(() => {
    Connection.REAUTH_BEFORE = 0.5;
    Connection.REAUTH_RETRY = 0.1;
  });
  afterEach(async () => {
    Connection.REAUTH_BEFORE = before.reauthBefore;
    Connection.REAUTH_RETRY = before.reauthRetry;
    await fake.close();
  });

  it("keeps one socket through three token lifetimes of approved tool calls", async () => {
    const script: Array<Record<string, unknown>> = [];
    for (let n = 1; n <= 4; n++) {
      script.push(approval(n), { type: "delay", seconds: 0.7 }, { type: "content_delta", text: `ran ${n}. ` });
    }
    script.push({ type: "run_completed", duration: 1 });
    fake = new FakeIgni({ bearers: TOKENS, lifetime: LIFETIME, runScript: () => script });
    await fake.start();
    const igni = await client(new Tokens()).connect();
    const reply = await (await igni.sessions.create()).ask("sleep 55, sixteen times", { approve: true });
    expect(reply.text).toBe("ran 1. ran 2. ran 3. ran 4. ");
    expect(fake.decisions).toHaveLength(4);
    expect(fake.connections).toBe(1);
    expect(fake.reauthenticated.length).toBeGreaterThanOrEqual(3);
    expect(fake.frames.some((f) => f.type === "gateway_reauth")).toBe(false);
    await igni.close();
  }, 15_000);

  it("tries a refused fresh token again until one is taken", async () => {
    fake = new FakeIgni({
      bearers: TOKENS,
      lifetime: LIFETIME,
      runScript: () => [{ type: "delay", seconds: 1.6 }, { type: "content_delta", text: "still here" }],
    });
    await fake.start();
    const auth = new Tokens(["t-1", "t-unknown", ...TOKENS.slice(1)]);
    const igni = await client(auth).connect();
    expect((await (await igni.sessions.create()).ask("long")).text).toBe("still here");
    expect(fake.reauthRefused).toEqual(["t-unknown"]);
    expect(fake.reauthenticated[0]).toBe("t-2");
    expect(fake.connections).toBe(1);
    await igni.close();
  }, 10_000);

  it("cuts off a revoked app at its last token's end", async () => {
    fake = new FakeIgni({
      bearers: TOKENS,
      lifetime: LIFETIME,
      runScript: () => [{ type: "delay", seconds: 3 }, { type: "content_delta", text: "never" }],
    });
    await fake.start();
    const revoked = new AuthError("igni server refused the app's token request: invalid_client");
    const igni = await client(new Tokens(["t-1", revoked, revoked, revoked])).connect();
    await expect((await igni.sessions.create()).ask("long")).rejects.toBeInstanceOf(AuthError);
    expect(fake.reauthenticated).toEqual([]);
    expect(fake.connections).toBe(1);
    await igni.close();
  }, 10_000);

  it("follows a run on after a gateway from before closed the socket at the token's end", async () => {
    fake = new FakeIgni({
      bearers: TOKENS,
      lifetime: LIFETIME,
      reauth: false,
      runScript: () => [
        { type: "content_delta", text: "one, " },
        { type: "delay", seconds: 1.4 },
        { type: "content_delta", text: "two" },
        { type: "run_completed", duration: 1 },
      ],
    });
    await fake.start();
    const igni = await client(new Tokens()).connect();
    expect((await (await igni.sessions.create()).ask("long")).text).toBe("one, two");
    expect(fake.connections).toBe(2);
    expect(fake.reauthenticated).toEqual([]);
    await igni.close();
  }, 10_000);

  it("offers an approval igni asked for while the socket was down, once, after the attach", async () => {
    fake = new FakeIgni({
      bearers: TOKENS,
      lifetime: LIFETIME,
      reauth: false,
      runScript: () => [
        { type: "content_delta", text: "working. " },
        { type: "delay", seconds: 1.2 },
        approval(1),
        { type: "content_delta", text: "done" },
        { type: "run_completed", duration: 1 },
      ],
    });
    await fake.start();
    const igni = await client(new Tokens(TOKENS, 0.5)).connect();
    const session = await igni.sessions.create();
    const offered: string[] = [];
    const text: string[] = [];
    for await (const item of session.send("long")) {
      if (item instanceof ApprovalRequested) {
        offered.push(...item.requirements.map((r) => r.requirement_id ?? ""));
        await item.allow();
      } else if (item.type === "content_delta") {
        text.push(String((item as { text?: unknown }).text));
      }
    }
    expect(offered).toEqual(["req-1"]);
    expect(fake.decisions).toHaveLength(1);
    expect(text).toEqual(["working. ", "done"]);
    expect(fake.connections).toBe(2);
    await igni.close();
  }, 10_000);

  it("ends a run that ended while the socket was down with RunInterrupted, not a hang", async () => {
    fake = new FakeIgni({
      bearers: TOKENS,
      lifetime: LIFETIME,
      reauth: false,
      runScript: () => [{ type: "delay", seconds: 1.1 }, { type: "content_delta", text: "lost" }],
    });
    await fake.start();
    const igni = await client(new Tokens(TOKENS, 0.5)).connect();
    const session = await igni.sessions.create();
    const failed = session.ask("long");
    await expect(failed).rejects.toBeInstanceOf(RunInterrupted);
    await expect(failed).rejects.toThrow(/ended while it was down/);
    await igni.close();
  }, 15_000);
});

describe("the parts", () => {
  it("reads how long the socket has from the upgrade's header", () => {
    const socket = (headers?: Record<string, string>) => ({ responseHeaders: headers }) as unknown as Socket;
    expect(expiresIn(socket({ [EXPIRES_IN_HEADER.toLowerCase()]: "630" }))).toBe(630);
    for (const said of [{}, { [EXPIRES_IN_HEADER.toLowerCase()]: "soon" }, { [EXPIRES_IN_HEADER.toLowerCase()]: "-1" }]) {
      expect(expiresIn(socket(said))).toBeNull();
    }
    expect(expiresIn(socket(undefined))).toBeNull();
  });

  it("suspends runs, ends calls, and hands a pause an attach shows again to its session's runs", async () => {
    const router = new Router();
    const call = router.expect("rpc-1");
    const run = router.openStream("run-1", undefined, "s-1");
    const other = router.openStream("run-2", undefined, "s-2");
    const follower = router.follow();
    router.suspend(new RunInterrupted("dropped"));
    await expect(call.promise).rejects.toBeInstanceOf(RunInterrupted);
    expect(await run.get()).toBeInstanceOf(Suspension);
    expect(await other.get()).toBeInstanceOf(Suspension);
    expect(await follower.get()).toBeInstanceOf(Interruption);

    router.expect("attach-1");
    router.forget("attach-1");
    const shown = { type: "run_paused", id: "attach-1", session_id: "s-1", requirements: [] };
    router.deliver(shown);
    router.deliver({ type: "stream_end", id: "attach-1", session_id: "s-1" });
    router.deliver({ type: "run_paused", id: "someone-else", session_id: "s-1", requirements: [] });
    expect(await run.get()).toBe(shown);
    expect(run.empty && other.empty).toBe(true);

    router.resume();
    expect(await run.get()).toBeInstanceOf(Resumption);
    expect(await other.get()).toBeInstanceOf(Resumption);
    router.deliver(shown);
    expect(run.empty).toBe(true);
  });

  it("tells a run and its answers of a drop once, through their one queue", async () => {
    const router = new Router();
    const queue = new AsyncQueue<StreamItem>();
    router.openStream("run-1", queue, "s-1");
    router.openStream("hitl-1", queue, "s-1");
    router.suspend(new RunInterrupted("dropped"));
    router.resume();
    expect(await queue.get()).toBeInstanceOf(Suspension);
    expect(await queue.get()).toBeInstanceOf(Resumption);
    expect(queue.empty).toBe(true);
  });
});

describe("a run asked after once the socket is open again", () => {
  /** Just what a Run reaches for: the router, the target, `send`, and `ask`'s answers in turn. */
  const stubConn = (...answers: Array<Error | Record<string, unknown>>) => {
    const conn = {
      router: new Router(),
      target: { standing: "window", describe: () => "igni in Fleet via the stub" },
      asked: 0,
      send: async () => undefined,
      ask: async () => {
        conn.asked += 1;
        const answer = answers.shift();
        if (answer instanceof Error) {
          throw answer;
        }
        return answer;
      },
    };
    return conn;
  };

  const follow = (conn: ReturnType<typeof stubConn>) => {
    const run = new Run(conn as unknown as Connection, "s-1");
    return (async () => {
      const seen: unknown[] = [];
      for await (const item of run.stream({ type: "user_message", id: "run-1", session_id: "s-1", text: "long" })) {
        seen.push(item);
      }
      return seen;
    })();
  };

  it("waits for the next resume when the socket drops under the question", async () => {
    const going = { type: "rpc_response", result: { sessions: [{ session_id: "s-1", state: "running" }] } };
    const conn = stubConn(new RunInterrupted("dropped again"), going);
    const seen = follow(conn);
    for (let i = 0; i < 2; i++) {
      conn.router.suspend(new RunInterrupted("dropped"));
      conn.router.resume();
      await new Promise((r) => setTimeout(r, 10));
    }
    conn.router.deliver({ type: "content_delta", id: "run-1", session_id: "s-1", text: "after" });
    conn.router.deliver({ type: "stream_end", id: "run-1", session_id: "s-1" });
    const items = (await seen) as Array<{ type: string; text?: string }>;
    expect(items.filter((i) => i.type === "content_delta").map((i) => i.text)).toEqual(["after"]);
    expect(conn.asked).toBe(2);
  });

  it("ends with RunInterrupted when igni cannot be asked", async () => {
    const conn = stubConn(new Unavailable("list_session_states got no answer"));
    const seen = follow(conn);
    conn.router.suspend(new RunInterrupted("dropped"));
    conn.router.resume();
    await expect(seen).rejects.toThrow(/could not be found again/);
  });
});
