import { afterEach, describe, expect, it } from "vitest";

import { ApprovalRequested, Decision, EditRefused } from "./approvals.js";
import { IgniClient } from "./client.js";
import type { HitlDecision, RunPaused } from "./models.generated.js";
import { relay } from "./relay.js";
import { Local } from "./targets.js";
import { FakeIgni } from "./testing/fakeIgni.js";

let fake: FakeIgni;
let igni: IgniClient | null = null;

afterEach(async () => {
  await igni?.close();
  igni = null;
  fake?.close();
});

const editable = {
  run: {
    chunks: ["thinking"],
    pause: [{ requirement_id: "q1", tool_name: "write_file", editable: true, tool_args: { path: "a.txt" } }],
    afterApproval: [" done"],
  },
};

async function start(options: ConstructorParameters<typeof FakeIgni>[0]) {
  fake = new FakeIgni(options);
  await fake.start();
  igni = await new IgniClient(new Local({ url: fake.wsUrl })).connect();
  return igni.sessions.create();
}

const batches = () =>
  fake.frames.filter((f) => f.type === "hitl_response_batch").map((f) => f.decisions as Record<string, unknown>[]);

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
}

describe("an edited decision", () => {
  it("allows once and carries its arguments; a plain one carries none", () => {
    const d = Decision.allowEdited({ path: "b.txt" });
    expect([d.action, d.choice]).toEqual(["confirm", "once"]);
    expect(d.frame("q1")).toEqual({ type: "hitl_decision", requirement_id: "q1", action: "confirm", choice: "once", edited_args: { path: "b.txt" } });
    expect("edited_args" in Decision.allow().frame("q1")).toBe(false);
  });

  const paused = (editable: boolean): RunPaused =>
    ({ type: "run_paused", run_id: "r", requirements: [{ requirement_id: "q1", tool_name: "x", editable }] }) as RunPaused;

  it("is refused for a call that is not editable, and nothing is sent", async () => {
    const sent: HitlDecision[][] = [];
    const request = new ApprovalRequested(paused(false), async (d) => void sent.push(d));
    await expect(request.decide(new Map([["q1", Decision.allowEdited({ a: 1 })]]))).rejects.toThrow("cannot be edited");
    expect(sent).toEqual([]);
    expect(request.answered).toBe(false);
  });

  it("goes only with allowing once", async () => {
    const sent: HitlDecision[][] = [];
    const request = new ApprovalRequested(paused(true), async (d) => void sent.push(d));
    const always = new Decision("confirm", "always", { a: 1 });
    await expect(request.decide(new Map([["q1", always]]))).rejects.toThrow("allowing the call once");
    const reject = new Decision("reject", "once", { a: 1 });
    await expect(request.decide(new Map([["q1", reject]]))).rejects.toThrow("allowing the call once");
    expect(sent).toEqual([]);
  });
});

describe("a run with an editable call", () => {
  it("goes on with the edited arguments", async () => {
    const session = await start(editable);
    for await (const item of session.send("write")) {
      if (item instanceof ApprovalRequested) {
        expect(item.requirements[0]?.editable).toBe(true);
        await item.decide(new Map([["q1", Decision.allowEdited({ path: "b.txt" })]]));
      }
    }
    expect(batches()).toEqual([[expect.objectContaining({ requirement_id: "q1", edited_args: { path: "b.txt" } })]]);
  });

  it("yields EditRefused when igni refuses the edit, and the same approval can be answered again", async () => {
    const session = await start({ ...editable, refuseEdits: true });
    const refused: EditRefused[] = [];
    for await (const item of session.send("write")) {
      if (item instanceof ApprovalRequested) {
        await item.decide(new Map([["q1", Decision.allowEdited({ path: "/etc/passwd" })]]));
      } else if (item instanceof EditRefused) {
        refused.push(item);
        expect(item.approval.answered).toBe(false);
        await item.approval.allow();
      }
    }
    expect(refused).toHaveLength(1);
    expect(refused[0]!.reason).toContain("do not fit the tool");
    expect(batches()).toHaveLength(2);
    expect(batches()[1]![0]).not.toHaveProperty("edited_args");
  });
});

describe("the relay", () => {
  it("passes the page's edited arguments on, and says a refused edit as edit_refused with the approval waiting again", async () => {
    const session = await start({ ...editable, refuseEdits: true });
    const sent: Record<string, unknown>[] = [];
    const chat = relay(session, { send: (e) => void sent.push(e) }, { mayApprove: () => true });
    await chat.apply({ type: "send", text: "write" });
    await until(() => sent.some((e) => e.type === "run_paused"));
    const runId = sent.find((e) => e.type === "run_paused")!.run_id as string;
    await chat.apply({
      type: "approve",
      run_id: runId,
      decisions: [{ requirement_id: "q1", action: "confirm", choice: "once", edited_args: { path: "/etc/passwd" } }],
    });
    await until(() => sent.some((e) => e.type === "error"));
    expect(sent.find((e) => e.type === "error")).toMatchObject({ code: "edit_refused" });
    expect(batches()[0]![0]).toMatchObject({ edited_args: { path: "/etc/passwd" } });
    // The approval waits again: a plain answer now goes through.
    await chat.apply({ type: "approve", run_id: runId, decisions: [{ requirement_id: "q1", action: "confirm", choice: "once" }] });
    await until(() => sent.some((e) => e.type === "run_completed"));
  });
});

describe("ask", () => {
  it("throws NotAllowed when igni refuses the approver's changes", async () => {
    const session = await start({ ...editable, refuseEdits: true });
    await expect(session.ask("write", { approve: () => Decision.allowEdited({ path: "x" }) })).rejects.toThrow("do not fit the tool");
  });
});
