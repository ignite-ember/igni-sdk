import { afterEach, describe, expect, it } from "vitest";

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
