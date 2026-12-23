import { afterEach, describe, expect, it } from "vitest";

import { ApprovalRequested } from "./approvals.js";
import { IgniClient } from "./client.js";
import { relay, RelayRefused } from "./relay.js";
import { Local } from "./targets.js";
import { FakeIgni } from "./testing/fakeIgni.js";

let fake: FakeIgni;
let igni: IgniClient | null = null;

afterEach(async () => {
  await igni?.close();
  igni = null;
  fake.close();
});

async function start(fakeOptions: ConstructorParameters<typeof FakeIgni>[0] = {}) {
  fake = new FakeIgni(fakeOptions);
  await fake.start();
  igni = await new IgniClient(new Local({ url: fake.wsUrl })).connect();
  const session = await igni.sessions.create();
  const sent: Record<string, unknown>[] = [];
  return { session, sent, sink: { send: (e: Record<string, unknown>) => void sent.push(e) } };
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
}

const types = (sent: Record<string, unknown>[]) => sent.map((e) => e.type);

describe("relay", () => {
  it("forwards a run's events to the sink as JSON", async () => {
    const { session, sent, sink } = await start({ run: { chunks: ["Hello, ", "world"] } });
    const chat = relay(session, sink);
    expect(await chat.apply({ type: "send", text: "hi" })).toEqual({ ok: true });
    await until(() => types(sent).includes("run_completed"));
    expect(sent.filter((e) => e.type === "content_delta").map((e) => e.text)).toEqual(["Hello, ", "world"]);
    expect(JSON.parse(JSON.stringify(sent))).toEqual(sent);
  });

  it("mentions attached files in the prompt", async () => {
    const { session, sink } = await start({ run: { chunks: ["ok"] } });
    await relay(session, sink).apply({ type: "send", text: "read", attachments: [{ name: "a.csv", path: "att/a.csv" }] });
    await until(() => fake.frames.some((f) => f.type === "user_message"));
    expect(fake.frames.find((f) => f.type === "user_message")).toMatchObject({ text: "read @att/a.csv" });
  });

  const pausing = {
    run: {
      chunks: ["thinking"],
      pause: [{ requirement_id: "q1", tool_name: "bash" }],
      afterApproval: [" done"],
    },
  };

  it("passes an approval on as run_paused, and answers it when the host lets the person", async () => {
    const { session, sent, sink } = await start(pausing);
    const asked: unknown[] = [];
    const chat = relay(session, sink, { mayApprove: (reqs) => (asked.push(reqs), true) });
    await chat.apply({ type: "send", text: "do it" });
    await until(() => types(sent).includes("run_paused"));
    const paused = sent.find((e) => e.type === "run_paused")!;
    await chat.apply({
      type: "approve",
      run_id: paused.run_id as string,
      decisions: [{ requirement_id: "q1", action: "confirm", choice: "once" }],
    });
    expect(asked).toHaveLength(1);
    await until(() => types(sent).includes("run_completed"));
    expect(fake.frames.find((f) => f.type === "hitl_response_batch")).toBeTruthy();
    await expect(
      chat.apply({ type: "approve", run_id: paused.run_id as string, decisions: [] }),
    ).rejects.toBeInstanceOf(RelayRefused);
  });

  it("goes on with the run when the page answers before the sink has finished sending the approval", async () => {
    const { session, sent } = await start(pausing);
    const chat = relay(
      session,
      {
        send: async (e: Record<string, unknown>) => {
          sent.push(e);
          if (e.type !== "run_paused") return;
          // A sink that waits for the page to take the event: its answer is back before this returns.
          await chat.apply({
            type: "approve",
            run_id: e.run_id as string,
            decisions: [{ requirement_id: "q1", action: "confirm", choice: "once" }],
          });
        },
      },
      { mayApprove: () => true },
    );
    await chat.apply({ type: "send", text: "do it" });
    await until(() => types(sent).includes("run_completed"));
  });

  it("sends a retry as a forced prompt", async () => {
    const { session, sent, sink } = await start({ run: { chunks: ["again"] } });
    await relay(session, sink).apply({ type: "retry", text: "hi" });
    await until(() => types(sent).includes("run_completed"));
    expect(fake.frames.find((f) => f.type === "user_message")).toMatchObject({ text: "hi", force: true });
  });

  it("passes an approval answered elsewhere on as requirement_resolved", async () => {
    const { session, sent, sink } = await start({ ...pausing, forgetApprovals: true });
    const chat = relay(session, sink, { mayApprove: () => true });
    await chat.apply({ type: "send", text: "do it" });
    await until(() => types(sent).includes("run_paused"));
    const runId = sent.find((e) => e.type === "run_paused")!.run_id as string;
    await chat
      .apply({ type: "approve", run_id: runId, decisions: [{ requirement_id: "q1", action: "confirm", choice: "once" }] })
      .catch(() => {});
    await until(() => types(sent).includes("requirement_resolved"));
    expect(sent.find((e) => e.type === "requirement_resolved")).toEqual({ type: "requirement_resolved", requirement_id: "q1" });
  });

  it("refuses an approval the host does not allow, or when it says nothing", async () => {
    for (const mayApprove of [undefined, () => false]) {
      const { session, sent, sink } = await start(pausing);
      const chat = relay(session, sink, { mayApprove });
      await chat.apply({ type: "send", text: "do it" });
      await until(() => types(sent).includes("run_paused"));
      const runId = sent.find((e) => e.type === "run_paused")!.run_id as string;
      await expect(
        chat.apply({ type: "approve", run_id: runId, decisions: [{ requirement_id: "q1", action: "confirm", choice: "once" }] }),
      ).rejects.toThrow("You may not answer these tool calls.");
      expect(fake.frames.some((f) => f.type === "hitl_response_batch")).toBe(false);
      await igni?.close();
      igni = null;
      fake.close();
    }
    fake = new FakeIgni();
  });

  it("refuses an approval for a run that waits on nothing", async () => {
    const { session, sink } = await start();
    await expect(
      relay(session, sink, { mayApprove: () => true }).apply({ type: "approve", run_id: "r-x", decisions: [] }),
    ).rejects.toThrow("Nothing of this run is waiting");
  });

  it("passes a failed run on as run_error", async () => {
    const { session, sent, sink } = await start({ run: { error: "provider down" } });
    await relay(session, sink).apply({ type: "send", text: "hi" });
    await until(() => types(sent).includes("run_error"));
    expect(sent.find((e) => e.type === "run_error")?.error).toContain("provider down");
  });

  it("has one thread when the host gives it no sessions", async () => {
    const { session, sink } = await start();
    const chat = relay(session, sink);
    await expect(chat.apply({ type: "list_threads" })).rejects.toThrow("This chat has one thread.");
    await expect(chat.apply({ type: "open_thread", session_id: "s-2" })).rejects.toThrow("This chat has one thread.");
  });

  it("lists threads and opens one, reading its history", async () => {
    const { session, sink } = await start({
      answers: {
        list_sessions: { sessions: [{ session_id: "s-1", name: "First" }] },
        get_chat_history: [{ role: "user", content: "earlier" }],
      },
    });
    const chat = relay(session, sink, { sessions: igni!.sessions });
    expect(await chat.apply({ type: "list_threads" })).toMatchObject([{ session_id: "s-1" }]);
    expect(await chat.apply({ type: "open_thread", session_id: "s-1" })).toEqual([{ role: "user", content: "earlier" }]);
    expect(chat.current.id).toBe("s-1");
  });

  it("stores an upload and answers where it went, or refuses with igni's reason", async () => {
    const { session, sink } = await start({
      answers: {
        upload_attachment: (args: Record<string, unknown>) =>
          args.filename === "big.zip" ? { error: "too large" } : { path: `att/${args.filename}`, size: 1 },
      },
    });
    const chat = relay(session, sink);
    expect(await chat.apply({ type: "upload", filename: "a.csv", content_base64: "YQ==" })).toEqual({
      name: "a.csv",
      path: "att/a.csv",
    });
    await expect(chat.apply({ type: "upload", filename: "big.zip", content_base64: "YQ==" })).rejects.toThrow("too large");
  });

  it("cancels the session's run", async () => {
    const { session, sink } = await start({ answers: { cancel_run: { cancelled: true } } });
    await relay(session, sink).apply({ type: "cancel" });
    expect(fake.frames.some((f) => f.type === "cancel_run" || (f.type === "rpc_request" && f.method === "cancel_run"))).toBe(true);
  });
});

describe("relay against a run that ends its stream at the pause, as igni does", () => {
  // igni ends a run's stream when it pauses; the answer opens the stream the run goes on in.
  const script = () => [
    { type: "run_started" },
    { type: "content_delta", text: "asking" },
    { type: "run_paused", requirements: [{ requirement_id: "q1", tool_name: "bash" }] },
    { type: "tool_started", tool_name: "bash" },
    { type: "tool_completed", summary: "ran" },
    { type: "content_delta", text: " done" },
    { type: "run_completed" },
  ];

  it("passes on what the run does after an approval the page answers later", async () => {
    const { session, sent, sink } = await start({ runScript: script });
    const chat = relay(session, sink, { mayApprove: () => true });
    await chat.apply({ type: "send", text: "do it" });
    await until(() => types(sent).includes("run_paused"));
    // The person reads the card for a while: the stream that paused has long ended.
    await new Promise((r) => setTimeout(r, 100));
    const runId = sent.find((e) => e.type === "run_paused")!.run_id as string;
    await chat.apply({ type: "approve", run_id: runId, decisions: [{ requirement_id: "q1", action: "confirm", choice: "once" }] });
    await until(() => types(sent).includes("run_completed"));
    expect(types(sent)).toEqual(expect.arrayContaining(["tool_started", "tool_completed", "run_completed"]));
    expect(sent.filter((e) => e.type === "content_delta").map((e) => e.text)).toEqual(["asking", " done"]);
  });

  /** A run stopped at its approval, with the ids another client's answer streams under. */
  async function paused(options: { sessions?: boolean } = {}) {
    const { session, sent, sink } = await start({ runScript: script });
    const chat = relay(session, sink, { mayApprove: () => true, ...(options.sessions ? { sessions: igni!.sessions } : {}) });
    await chat.apply({ type: "send", text: "do it" });
    await until(() => types(sent).includes("run_paused"));
    await new Promise((r) => setTimeout(r, 30));
    const runId = sent.find((e) => e.type === "run_paused")!.run_id as string;
    const say = (event: Record<string, unknown>) => fake.broadcast({ session_id: session.id, ...event });
    const rest = (id: string, events: Record<string, unknown>[]) => {
      for (const event of events) say({ id, run_id: runId, ...event });
      say({ id, type: "stream_end" });
    };
    const approve = (id = "q1") =>
      chat.apply({ type: "approve", run_id: runId, decisions: [{ requirement_id: id, action: "confirm", choice: "once" }] });
    const settle = () => new Promise((r) => setTimeout(r, 80));
    return { chat, sent, say, rest, runId, approve, settle };
  }
  const finish = [
    { type: "tool_started", tool_name: "bash" },
    { type: "tool_completed", summary: "ran" },
    { type: "content_delta", text: " done" },
    { type: "run_completed" },
  ];
  const AFTER = ["requirement_resolved", "tool_started", "tool_completed", "content_delta", "run_completed"];
  const after = (sent: Record<string, unknown>[]) => types(sent).slice(types(sent).indexOf("run_paused") + 1);

  // Another client's answer carries an id; one igni gives itself (a changed mode, a new rule) has none.
  it.each(["hitl-elsewhere", ""])("passes on the rest of a run answered elsewhere, once (stream id %j)", async (id) => {
    const { sent, say, rest, approve, settle } = await paused();
    say({ type: "requirement_resolved", requirement_id: "q1" });
    rest(id, finish);
    await settle();
    expect(after(sent)).toEqual(AFTER);
    await expect(approve()).rejects.toThrow("Nothing of this run is waiting");
  });

  it("passes on the page's own answer's rest once, though igni broadcasts that the call is answered", async () => {
    const { sent, say, approve, settle } = await paused();
    const answering = approve();
    say({ type: "requirement_resolved", requirement_id: "q1" });
    await answering;
    await until(() => types(sent).includes("run_completed"));
    await settle();
    expect(after(sent).filter((t) => t !== "requirement_resolved")).toEqual(AFTER.slice(1));
  });

  it("waits for every call of an approval before it reads the rest elsewhere", async () => {
    const { session, sent, sink } = await start({
      runScript: () => [{ type: "run_paused", requirements: [{ requirement_id: "q1" }, { requirement_id: "q2" }] }],
    });
    const chat = relay(session, sink);
    await chat.apply({ type: "send", text: "do it" });
    await until(() => types(sent).includes("run_paused"));
    fake.broadcast({ session_id: session.id, type: "requirement_resolved", requirement_id: "q1" });
    fake.broadcast({ session_id: session.id, id: "other", type: "content_delta", text: "not ours" });
    await new Promise((r) => setTimeout(r, 60));
    expect(types(sent)).not.toContain("content_delta");
  });

  it("says a run cancelled elsewhere stopped, and passes on nothing after it", async () => {
    const { sent, say, rest, settle } = await paused();
    say({ type: "requirement_resolved", requirement_id: "q1" });
    say({ type: "info", text: "Cancelled." });
    say({ type: "stream_end" });
    rest("run-another-client", finish);
    await settle();
    expect(after(sent)).toEqual(["requirement_resolved", "run_stopped"]);
  });

  it("lets the page answer a second approval of a run answered elsewhere, and passes on its rest", async () => {
    const { sent, say, rest, approve, settle } = await paused();
    say({ type: "requirement_resolved", requirement_id: "q1" });
    const again = { type: "run_paused", requirements: [{ requirement_id: "q2", tool_name: "bash" }] };
    rest("hitl-elsewhere", [{ type: "tool_completed", summary: "ran" }, again]);
    // A client attaching is shown the approval again: it is the same one.
    rest("rpc-attach", [again]);
    await settle();
    expect(types(sent).filter((t) => t === "run_paused")).toHaveLength(2);
    await approve("q2");
    await until(() => fake.frames.some((f) => f.type === "hitl_response_batch"));
    const answer = fake.frames.filter((f) => f.type === "hitl_response_batch").at(-1)!;
    expect((answer.decisions as { requirement_id: string }[]).map((d) => d.requirement_id)).toEqual(["q2"]);
    // The fake plays the rest of its run under the page's answer.
    await until(() => types(sent).includes("run_completed"));
    await settle();
    expect(sent.filter((e) => e.text === " done")).toHaveLength(1);
  });

  it("passes on nothing of a run answered elsewhere once the page is in another thread", async () => {
    const { chat, sent, say, rest, settle } = await paused({ sessions: true });
    say({ type: "requirement_resolved", requirement_id: "q1" });
    await settle();
    await chat.apply({ type: "new_thread" });
    const before = sent.length;
    rest("hitl-elsewhere", finish);
    await settle();
    expect(sent.slice(before)).toEqual([]);
  });

  it.each(["before", "after"])("says once that a run answered elsewhere stopped when the page cancels it at its next approval (igni's word %s the reply)", async (order) => {
    const { chat, sent, say, rest, settle } = await paused();
    say({ type: "requirement_resolved", requirement_id: "q1" });
    rest("hitl-elsewhere", [{ type: "run_paused", requirements: [{ requirement_id: "q2" }] }]);
    await settle();
    const word = () => {
      say({ type: "requirement_resolved", requirement_id: "q2" });
      say({ type: "info", text: "Cancelled." });
      say({ type: "stream_end" });
    };
    if (order === "before") word();
    await chat.apply({ type: "cancel" });
    if (order === "after") word();
    await settle();
    expect(types(sent).filter((t) => t === "run_stopped")).toHaveLength(1);
  });

  it("says once that a run answered elsewhere stopped when the page cancels it as it works", async () => {
    const { chat, sent, say, settle } = await paused();
    say({ type: "requirement_resolved", requirement_id: "q1" });
    say({ id: "hitl-elsewhere", type: "tool_started", tool_name: "bash" });
    await settle();
    await chat.apply({ type: "cancel" });
    say({ type: "info", text: "Cancelled." });
    say({ id: "hitl-elsewhere", type: "stream_end" });
    await settle();
    expect(types(sent).filter((t) => t === "run_stopped")).toHaveLength(1);
  });

  it("lets a held run go when the page sends a new prompt, retries, cancels or leaves instead of answering", async () => {
    for (const next of [
      { type: "send", text: "something else" },
      { type: "retry", text: "again" },
      { type: "cancel" },
      { type: "new_thread" },
    ] as const) {
      // A run that pauses and then ends: its loop is held at the pause until something lets it go.
      let ended = false;
      const fakeSession = {
        id: "s-held",
        send: async function* () {
          try {
            yield new ApprovalRequested({ type: "run_paused", run_id: "r1", requirements: [] }, async () => {});
          } finally {
            ended = true;
          }
        },
        cancel: () => ({ result: async () => ({}) }),
        events: async function* () {},
      };
      const sessions = { create: async () => ({ ...fakeSession, id: "s-new" }) };
      const chat = relay(fakeSession as never, { send: () => {} }, { sessions: sessions as never });
      await chat.apply({ type: "send", text: "do it" });
      await new Promise((r) => setTimeout(r, 20));
      expect(ended).toBe(false);
      await chat.apply(next).catch(() => {});
      await until(() => ended);
    }
  });
});

describe("relay: a prompt sent while a run works, which igni queues behind it", () => {
  const settle = () => new Promise((r) => setTimeout(r, 80));

  /** A run at work; igni ends the stream of every prompt after the first without an event. */
  async function working(first: Record<string, unknown>[]) {
    const { session, sent, sink } = await start({ runScript: (text) => (text === "first" ? first : []) });
    const chat = relay(session, sink, { mayApprove: () => true });
    const say = (event: Record<string, unknown>) => fake.broadcast({ session_id: session.id, ...event });
    /** The queued prompt's own run: igni gives it no id. */
    const next = () => {
      say({ type: "run_started", run_id: "r-next" });
      say({ type: "content_delta", text: "second answer" });
      say({ type: "run_completed", run_id: "r-next" });
      say({ type: "stream_end" });
    };
    return { chat, sent, say, next };
  }
  const slow = [
    { type: "run_started" },
    { type: "delay", seconds: 0.15 },
    { type: "content_delta", text: "first answer" },
    { type: "run_completed" },
  ];

  it.each(["send", "retry"] as const)("does not say the working run stopped, and passes on the queued one after it (%s)", async (type) => {
    const { chat, sent, next } = await working(slow);
    await chat.apply({ type: "send", text: "first" });
    await until(() => types(sent).includes("run_started"));
    await chat.apply({ type, text: "second" });
    await until(() => types(sent).includes("run_completed"));
    await settle();
    expect(types(sent)).toEqual(["run_started", "content_delta", "run_completed"]);
    next();
    await settle();
    expect(types(sent).slice(3)).toEqual(["run_started", "content_delta", "run_completed"]);
  });

  it("passes on nothing of another client's run after the page's", async () => {
    const { chat, sent, say } = await working(slow);
    await chat.apply({ type: "send", text: "first" });
    await until(() => types(sent).includes("run_started"));
    await chat.apply({ type: "send", text: "second" });
    await until(() => types(sent).includes("run_completed"));
    const before = sent.length;
    say({ id: "other", type: "run_started", run_id: "r-other" });
    say({ id: "other", type: "run_completed", run_id: "r-other" });
    say({ id: "other", type: "stream_end" });
    await settle();
    expect(sent.slice(before)).toEqual([]);
  });

  it("says once that a stopped run stopped, and still passes on the prompt queued behind it", async () => {
    const { chat, sent, next } = await working([{ type: "run_started" }, { type: "delay", seconds: 0.15 }, { type: "info", text: "Cancelled." }]);
    await chat.apply({ type: "send", text: "first" });
    await until(() => types(sent).includes("run_started"));
    await chat.apply({ type: "send", text: "second" });
    await chat.apply({ type: "cancel" });
    await until(() => types(sent).includes("run_stopped"));
    next();
    await settle();
    expect(types(sent)).toEqual(["run_started", "info", "run_stopped", "run_started", "content_delta", "run_completed"]);
  });

  it("passes on the rest of another client's run the page's prompt was queued behind", async () => {
    const { chat, sent, say } = await working([]);
    await chat.apply({ type: "send", text: "mine" });
    await settle();
    expect(sent).toEqual([]);
    say({ id: "other", type: "content_delta", text: "answering both" });
    say({ id: "other", type: "run_completed", run_id: "r-other" });
    say({ id: "other", type: "stream_end" });
    await settle();
    expect(types(sent)).toEqual(["content_delta", "run_completed"]);
  });

  it("reads the rest of a run answered elsewhere first, then the prompt queued behind it", async () => {
    const { chat, sent, say, next } = await working([
      { type: "run_started" },
      { type: "delay", seconds: 0.1 },
      { type: "run_paused", requirements: [{ requirement_id: "q1" }] },
    ]);
    await chat.apply({ type: "send", text: "first" });
    await until(() => types(sent).includes("run_started"));
    await chat.apply({ type: "send", text: "second" });
    await until(() => types(sent).includes("run_paused"));
    say({ type: "requirement_resolved", requirement_id: "q1" });
    say({ id: "hitl-other", type: "content_delta", text: "first answer" });
    say({ id: "hitl-other", type: "run_completed", run_id: "r-first" });
    say({ id: "hitl-other", type: "stream_end" });
    next();
    await settle();
    expect(sent.filter((e) => e.type === "content_delta").map((e) => e.text)).toEqual(["first answer", "second answer"]);
    expect(types(sent)).not.toContain("run_stopped");
  });

  it("does not say the new run stopped when a prompt withdraws an approval", async () => {
    const { session, sent, sink } = await start({
      runScript: (text) => [{ type: "run_started" }, { type: "run_paused", requirements: [{ requirement_id: `q-${text}` }] }],
    });
    const chat = relay(session, sink, { mayApprove: () => true });
    await chat.apply({ type: "send", text: "first" });
    await until(() => types(sent).includes("run_paused"));
    await chat.apply({ type: "send", text: "second" });
    fake.broadcast({ session_id: session.id, type: "requirement_resolved", requirement_id: "q-first" });
    await until(() => types(sent).filter((t) => t === "run_paused").length === 2);
    await settle();
    expect(types(sent)).not.toContain("run_stopped");
  });

  it("does not say a run stopped when something follows its last word", async () => {
    const { session, sent, sink } = await start({
      runScript: () => [{ type: "run_started" }, { type: "run_completed" }, { type: "info", text: "saved" }],
    });
    await relay(session, sink).apply({ type: "send", text: "hi" });
    await until(() => types(sent).includes("info"));
    await settle();
    expect(types(sent)).toEqual(["run_started", "run_completed", "info"]);
  });

  it("keeps the approval answerable when the cancel is refused", async () => {
    const { session, sent, sink } = await start({
      answers: { cancel_run: { error: "not now" } },
      runScript: () => [{ type: "run_paused", requirements: [{ requirement_id: "q1" }] }, { type: "run_completed" }],
    });
    const chat = relay(session, sink, { mayApprove: () => true });
    await chat.apply({ type: "send", text: "do it" });
    await until(() => types(sent).includes("run_paused"));
    await expect(chat.apply({ type: "cancel" })).rejects.toThrow("not now");
    const runId = sent.find((e) => e.type === "run_paused")!.run_id as string;
    await chat.apply({ type: "approve", run_id: runId, decisions: [{ requirement_id: "q1", action: "confirm", choice: "once" }] });
    await until(() => types(sent).includes("run_completed"));
  });
});

describe("relay: the session's broadcasts and its threads", () => {
  it("passes on igni's requirement_resolved, with what an edit changed", async () => {
    const { session, sent, sink } = await start({ run: { chunks: ["x"] } });
    relay(session, sink);
    await new Promise((r) => setTimeout(r, 20));
    const resolved = {
      type: "requirement_resolved",
      session_id: session.id,
      requirement_id: "q1",
      edited: true,
      original_args: { command: "touch a" },
      edited_args: { command: "touch b" },
    };
    fake.broadcast(resolved);
    await until(() => types(sent).includes("requirement_resolved"));
    expect(sent.find((e) => e.type === "requirement_resolved")).toMatchObject(resolved);
  });

  it("does not pass on another session's requirement_resolved", async () => {
    const { session, sent, sink } = await start({ run: { chunks: ["x"] } });
    relay(session, sink);
    await new Promise((r) => setTimeout(r, 20));
    fake.broadcast({ type: "requirement_resolved", session_id: "someone-else", requirement_id: "q9" });
    await new Promise((r) => setTimeout(r, 50));
    expect(types(sent)).not.toContain("requirement_resolved");
  });

  it("starts a new thread on a session of its own, and refuses without sessions", async () => {
    const { session, sink } = await start({ run: { chunks: ["x"] } });
    await expect(relay(session, sink).apply({ type: "new_thread" })).rejects.toBeInstanceOf(RelayRefused);
    const chat = relay(session, sink, { sessions: igni!.sessions });
    const made = (await chat.apply({ type: "new_thread" })) as { session_id: string };
    expect(made.session_id).toBeTruthy();
    expect(made.session_id).not.toBe(session.id);
    expect(chat.current.id).toBe(made.session_id);
  });

  it("stays in its thread, with its approval still answerable, when another cannot be opened", async () => {
    const { session, sent, sink } = await start({
      runScript: () => [{ type: "run_paused", requirements: [{ requirement_id: "q1" }] }, { type: "content_delta", text: "after" }, { type: "run_completed" }],
    });
    const sessions = { open: async () => Promise.reject(new Error("no such thread")) };
    const chat = relay(session, sink, { mayApprove: () => true, sessions: sessions as never });
    await chat.apply({ type: "send", text: "do it" });
    await until(() => types(sent).includes("run_paused"));
    await expect(chat.apply({ type: "open_thread", session_id: "gone" })).rejects.toThrow("no such thread");
    const runId = sent.find((e) => e.type === "run_paused")!.run_id as string;
    await chat.apply({ type: "approve", run_id: runId, decisions: [{ requirement_id: "q1", action: "confirm", choice: "once" }] });
    await until(() => types(sent).includes("run_completed"));
    expect(sent.filter((e) => e.text === "after")).toHaveLength(1);
  });

  it("says a run igni ends without a last word stopped", async () => {
    const { session, sent, sink } = await start({ runScript: () => [{ type: "run_started" }, { type: "info", text: "Cancelled." }] });
    await relay(session, sink).apply({ type: "send", text: "go" });
    await until(() => types(sent).includes("run_stopped"));
    expect(types(sent)).toEqual(["run_started", "info", "run_stopped"]);
  });

  it("drops the events of a run in a thread the page has left", async () => {
    const { session, sent, sink } = await start({
      runScript: () => [{ type: "run_started" }, { type: "delay", seconds: 0.1 }, { type: "content_delta", text: "late" }, { type: "run_completed" }],
    });
    const chat = relay(session, sink, { sessions: igni!.sessions });
    await chat.apply({ type: "send", text: "go" });
    await until(() => types(sent).includes("run_started"));
    await chat.apply({ type: "new_thread" });
    await new Promise((r) => setTimeout(r, 300));
    // What the old run streams after the switch is not the new thread's.
    expect(sent.filter((e) => e.type === "content_delta")).toEqual([]);
  });
});
