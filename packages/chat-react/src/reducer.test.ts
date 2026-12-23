/**
 * The reducer over recorded event sequences, as igni sends them: tokens, tool
 * calls and results, approvals asked and resolved, a run that fails or is
 * stopped, a plan, and a thread's history.
 */
import { describe, expect, it } from "vitest";

import type { ChatEvent } from "./events.js";
import { answered, EMPTY, fromHistory, interrupted, reduce, sent, type ChatState } from "./reducer.js";

function play(events: ChatEvent[], from: ChatState = EMPTY): ChatState {
  return events.reduce(reduce, from);
}

const kinds = (s: ChatState) => s.items.map((it) => it.kind);

describe("a run", () => {
  it("ends as stopped when igni says no last word, and only while it goes", () => {
    const going = play([{ type: "run_started", run_id: "r1" }, { type: "content_delta", text: "half" }], sent(EMPTY, "hi"));
    const stopped = reduce(going, { type: "run_stopped" });
    expect(stopped.running).toBe(false);
    expect(stopped.items.at(-1)).toMatchObject({ kind: "assistant", interrupted: "cancelled" });
    const done = reduce(going, { type: "run_completed", run_id: "r1" });
    expect(reduce(done, { type: "run_stopped" })).toBe(done);
  });

  it("streams the reply and its thinking each into one item", () => {
    const s = play(
      [
        { type: "run_started", run_id: "r1" },
        { type: "content_delta", text: "Let me ", is_thinking: true },
        { type: "content_delta", text: "think.", is_thinking: true },
        { type: "content_delta", text: "Hello " },
        { type: "content_delta", text: "there." },
        { type: "content_delta", text: "" },
        { type: "run_completed", run_id: "r1" },
      ],
      sent(EMPTY, "hi"),
    );
    expect(kinds(s)).toEqual(["user", "thinking", "assistant"]);
    expect(s.items[1]).toMatchObject({ text: "Let me think." });
    expect(s.items[2]).toMatchObject({ text: "Hello there." });
    expect(s.items[0]).toMatchObject({ runId: "r1" });
    expect(s.running).toBe(false);
  });

  it("is running from the prompt until its top-level run completes", () => {
    let s = sent(EMPTY, "hi", [{ name: "a.csv", path: "attachment:1" }]);
    expect(s.running).toBe(true);
    expect(s.items[0]).toMatchObject({ attachments: [{ name: "a.csv" }] });
    s = play([{ type: "run_started", run_id: "r1" }, { type: "run_completed", run_id: "sub", parent_run_id: "r1" }], s);
    expect(s.running).toBe(true);
    s = play([{ type: "run_completed", run_id: "r1" }], s);
    expect(s.running).toBe(false);
  });

  it("gives every item its own id", () => {
    const s = play([
      { type: "content_delta", text: "a" },
      { type: "info", text: "note" },
      { type: "content_delta", text: "b" },
    ]);
    expect(s.items.map((it) => it.id)).toEqual([1, 2, 3]);
  });
});

describe("tools", () => {
  it("closes each run's oldest running call with its result, unwrapped", () => {
    const s = play([
      { type: "tool_started", run_id: "r1", tool_name: "read_file", friendly_name: "Read", args_summary: "a.md" },
      { type: "tool_started", run_id: "r1", tool_name: "read_file", args_summary: "b.md" },
      {
        type: "tool_completed",
        run_id: "r1",
        full_result: "<untrusted_tool_output nonce=ab12>\nfirst\n</untrusted_tool_output nonce=ab12>",
      },
      { type: "tool_completed", run_id: "r1", summary: "second", is_error: true },
    ]);
    expect(s.items[0]).toMatchObject({ name: "read_file", friendlyName: "Read", status: "done", result: "first" });
    expect(s.items[1]).toMatchObject({ status: "error", result: "second", isError: true });
  });

  it("marks a refused call as not run, and keeps a diff", () => {
    const s = play([
      { type: "tool_started", run_id: "r1", tool_name: "edit_file" },
      { type: "tool_completed", run_id: "r1", is_rejected: true, diff_rows: [["+a", ""]] },
    ]);
    expect(s.items[0]).toMatchObject({ status: "rejected", diffRows: [["+a", ""]] });
  });

  it("takes a tool_error that repeats a failed result as already said", () => {
    const failed = play([
      { type: "tool_started", run_id: "r1", tool_name: "bash" },
      { type: "tool_completed", run_id: "r1", summary: "boom", is_error: true },
    ]);
    expect(play([{ type: "tool_error", run_id: "r1", error: "boom" }], failed)).toBe(failed);
  });

  it("fails the running call a tool_error names, or says it as an error when none runs", () => {
    const s = play([
      { type: "tool_started", run_id: "r1", tool_name: "bash" },
      { type: "tool_error", run_id: "r1", error: "timed out" },
      { type: "tool_error", run_id: "r9", error: "lost" },
    ]);
    expect(s.items[0]).toMatchObject({ status: "error", result: "timed out" });
    expect(s.items[1]).toMatchObject({ kind: "error", text: "lost" });
  });

  it("ignores a result no call is waiting for", () => {
    expect(play([{ type: "tool_completed", run_id: "r1", summary: "x" }])).toEqual(EMPTY);
  });
});

describe("approvals", () => {
  const paused: ChatEvent = {
    type: "run_paused",
    run_id: "r1",
    requirements: [
      { requirement_id: "q1", tool_name: "bash", details_pending: true },
      { requirement_id: "q2", tool_name: "write" },
    ],
  };

  it("waits as a card, its details filled in when they come", () => {
    const s = play([paused, { type: "requirement_details", requirement_id: "q1", details: "runs ls" }]);
    expect(s.items[0]).toMatchObject({ kind: "approval", runId: "r1", state: "pending" });
    const item = s.items[0];
    expect(item?.kind === "approval" && item.requirements[0]).toMatchObject({ details: "runs ls", details_pending: false });
  });

  it("is withdrawn once every call is resolved elsewhere", () => {
    const one = play([paused, { type: "requirement_resolved", requirement_id: "q1" }]);
    expect(one.items[0]).toMatchObject({ state: "pending", resolved: ["q1"] });
    const both = play([{ type: "requirement_resolved", requirement_id: "q2" }], one);
    expect(both.items[0]).toMatchObject({ state: "withdrawn" });
  });

  it("stays answered when answered here, whatever igni says after", () => {
    const asked = play([paused]);
    const done = answered(asked, asked.items[0]!.id, []);
    expect(done.items[0]).toMatchObject({ state: "answered" });
    const after = play(
      [
        { type: "requirement_resolved", requirement_id: "q1" },
        { type: "requirement_resolved", requirement_id: "q2" },
      ],
      done,
    );
    expect(after.items[0]).toMatchObject({ state: "answered" });
  });

  it("asks nothing for a pause with no calls", () => {
    expect(play([{ type: "run_paused", run_id: "r1", requirements: [] }])).toEqual(EMPTY);
  });
});

describe("a run cut off", () => {
  it("fails with its error and marks the reply as stopped", () => {
    const s = play(
      [{ type: "run_started", run_id: "r1" }, { type: "content_delta", text: "half" }, { type: "run_error", error: "provider down" }],
      sent(EMPTY, "hi"),
    );
    expect(kinds(s)).toEqual(["user", "assistant", "error"]);
    expect(s.items[1]).toMatchObject({ interrupted: "errored" });
    expect(s.running).toBe(false);
  });

  it("stopped by the person, marks the reply cancelled", () => {
    const s = interrupted(play([{ type: "content_delta", text: "half" }], sent(EMPTY, "hi")), "cancelled");
    expect(s.items[1]).toMatchObject({ interrupted: "cancelled" });
    expect(s.running).toBe(false);
    expect(interrupted(EMPTY, "cancelled").items).toEqual([]);
  });
});

describe("plans", () => {
  it("adds a submitted plan, settles it and ticks its tasks off", () => {
    let s = play([
      {
        type: "push_notification",
        channel: "plan_submitted",
        payload: { plan: " Do it ", run_id: "r1", tasks: [{ content: "Step", status: "pending" }] },
      },
    ]);
    expect(s.items[0]).toMatchObject({ kind: "plan", plan: "Do it", state: "pending", runId: "r1" });
    s = play([{ type: "push_notification", channel: "todos_updated", payload: { todos: [{ content: "Step", status: "completed" }] } }], s);
    expect(s.items[0]).toMatchObject({ tasks: [{ content: "Step", status: "completed" }] });
    s = play([{ type: "push_notification", channel: "plan_decided", payload: { run_id: "r1", decision: "approved" } }], s);
    expect(s.items[0]).toMatchObject({ state: "approved" });
  });

  it("ignores an empty plan and a push it does not draw", () => {
    expect(play([{ type: "push_notification", channel: "plan_submitted", payload: { plan: "  " } }])).toEqual(EMPTY);
    expect(play([{ type: "push_notification", channel: "user_sentiment", payload: {} }])).toEqual(EMPTY);
  });
});

describe("info, errors and unknown events", () => {
  it("draws info and errors, and ignores what it does not know", () => {
    const s = play([
      { type: "info", text: "Run cancelled" },
      { type: "error", text: "no such thread" },
      { type: "info" },
      { type: "stream_end" },
      { type: "welcome" } as unknown as ChatEvent,
    ]);
    expect(kinds(s)).toEqual(["info", "error"]);
  });
});

describe("history", () => {
  it("draws a thread's past turns", () => {
    const s = fromHistory([
      { role: "user", content: "hi", run_id: "r1" },
      { role: "thinking", content: "hm" },
      { role: "tool", tool_name: "bash", args: "ls", content: "a\nb", is_error: false },
      { role: "tool", tool_name: "rm", is_rejected: true },
      { role: "assistant", content: "done" },
      { role: "assistant", content: "" },
      { role: "stats" },
    ]);
    expect(kinds(s)).toEqual(["user", "thinking", "tool", "tool", "assistant"]);
    expect(s.items[2]).toMatchObject({ status: "done", result: "a\nb" });
    expect(s.items[3]).toMatchObject({ status: "rejected" });
    expect(s.running).toBe(false);
  });
});
