// @vitest-environment jsdom
/**
 * The workflows screen: listing, starting with checked input, a run folded
 * from its report and the pushes after it, cancel and retry, approvals
 * answered in place, and the compact layout.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { foldApproval, markAnswered } from "./approvals.js";
import { applyEvent, fromDetail, isEnded, isRetryable } from "./runModel.js";
import { readArgs } from "./StartWorkflowForm.js";
import { WorkflowRunView } from "./WorkflowRunView.js";
import type {
  WorkflowApprovalEvent,
  WorkflowEventRecord,
  WorkflowRunDetail,
  WorkflowRunSummary,
  WorkflowsTransport,
} from "./transport.js";
import { Workflows } from "./Workflows.js";

afterEach(cleanup);

const DETAIL: WorkflowRunDetail = {
  workflow_run_id: "r1",
  name: "review",
  state: "running",
  started_at: 1000,
  last_seq: 3,
  args: { topic: "a" },
  phases: [{ phase_id: "p1", title: "Find", state: "running", started_at: 1000 }],
  agent_calls: [
    { id: "a1", label: "finder", phase_id: "p1", state: "completed", started_at: 1000, ended_at: 1500 },
    { id: "a0", label: "loose", phase_id: null, state: "running", started_at: 1000 },
  ],
  logs: [{ ts: 1000, text: "hello" }],
};

const SUMMARY: WorkflowRunSummary = {
  workflow_run_id: "r1",
  name: "review",
  state: "running",
  started_at: 1000,
  last_seq: 3,
};

function ev(type: string, payload: unknown, run_seq: number, workflow_run_id = "r1"): WorkflowEventRecord {
  return { workflow_run_id, name: "review", ts: 2000 + run_seq, run_seq, type, payload };
}

function fake(overrides: Partial<WorkflowsTransport> = {}) {
  let push: (e: WorkflowEventRecord) => void = () => undefined;
  let ask: (e: WorkflowApprovalEvent) => void = () => undefined;
  const transport: WorkflowsTransport = {
    listWorkflows: vi.fn(async () => [
      { name: "review", description: "Reviews things", phases: [{ title: "Find" }, { title: "Check", detail: "twice" }] },
    ]),
    listRuns: vi.fn(async () => [SUMMARY]),
    getRun: vi.fn(async () => DETAIL),
    run: vi.fn(async () => ({ workflow_run_id: "r1", name: "review" })),
    cancel: vi.fn(async () => true),
    retry: vi.fn(async () => ({ workflow_run_id: "r2", name: "review" })),
    subscribe: vi.fn((cb) => {
      push = cb;
      return () => undefined;
    }),
    subscribeApprovals: vi.fn((cb) => {
      ask = cb;
      return () => undefined;
    }),
    approve: vi.fn(async () => undefined),
    ...overrides,
  };
  return { transport, push: (e: WorkflowEventRecord) => act(() => push(e)), ask: (e: WorkflowApprovalEvent) => act(() => ask(e)) };
}

describe("the run model", () => {
  it("files each call under its phase, and a call outside one apart", () => {
    const run = fromDetail(DETAIL);
    expect(run.phases[0].agents.map((a) => a.label)).toEqual(["finder"]);
    expect(run.loose.map((a) => a.label)).toEqual(["loose"]);
    expect(run.logs).toEqual(["hello"]);
    expect(run.lastSeq).toBe(3);
  });

  it("folds pushes after the report and ignores ones it already has or of another run", () => {
    let run = fromDetail(DETAIL);
    run = applyEvent(run, ev("log", { text: "old" }, 3));
    run = applyEvent(run, ev("log", { text: "other" }, 9, "r9"));
    expect(run.logs).toEqual(["hello"]);
    run = applyEvent(run, ev("phase_started", { phase_id: "p2", title: "Check" }, 4));
    run = applyEvent(run, ev("agent_started", { id: "a2", label: "checker", phase_id: "p2" }, 5));
    run = applyEvent(run, ev("agent_started", { id: "a3", label: "nowhere", phase_id: "zz" }, 6));
    run = applyEvent(run, ev("agent_completed", { id: "a2", status: "failed", error: "boom" }, 7));
    run = applyEvent(run, ev("agent_completed", { id: "a3", status: "timeout" }, 8));
    run = applyEvent(run, ev("phase_completed", { phase_id: "p2", status: "failed" }, 9));
    run = applyEvent(run, ev("log", { text: "more" }, 10));
    run = applyEvent(run, ev("mystery", {}, 11));
    expect(run.phases[1]).toMatchObject({ title: "Check", status: "failed", endedAt: 2009 });
    expect(run.phases[1].agents[0]).toMatchObject({ status: "failed", error: "boom", endedAt: 2007 });
    expect(run.loose.map((a) => [a.label, a.status])).toEqual([
      ["loose", "running"],
      ["nowhere", "timeout"],
    ]);
    expect(run.logs).toEqual(["hello", "more"]);
    expect(run.lastSeq).toBe(11);
    const done = applyEvent(run, ev("workflow_completed", { status: "completed", result: { ok: 1 } }, 12));
    expect(done).toMatchObject({ status: "completed", endedAt: 2012, result: { ok: 1 } });
    const failed = applyEvent(run, ev("workflow_failed", { error: "nope" }, 12));
    expect(failed).toMatchObject({ status: "failed", error: "nope" });
    const odd = applyEvent(run, ev("phase_started", null, 13));
    expect(odd.phases.at(-1)).toMatchObject({ id: "", title: "(unnamed phase)" });
  });

  it("knows which states have ended and which may be tried again", () => {
    expect(isEnded("running")).toBe(false);
    expect(isEnded("interrupted")).toBe(true);
    expect(isRetryable("completed")).toBe(false);
    expect(["failed", "cancelled", "interrupted"].every((s) => isRetryable(s as never))).toBe(true);
  });
});

describe("<WorkflowRunView>", () => {
  it("offers Cancel only while running, and Retry only on a run that may be tried again", () => {
    const base = fromDetail(DETAIL);
    const cancel = vi.fn();
    const retry = vi.fn();
    const { rerender } = render(<WorkflowRunView run={base} onCancel={cancel} onRetry={retry} now={5000} />);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    rerender(<WorkflowRunView run={{ ...base, status: "completed", endedAt: 4000, result: "fine" }} onCancel={cancel} onRetry={retry} />);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByText("fine")).toBeTruthy();
    rerender(<WorkflowRunView run={{ ...base, status: "interrupted", retryOf: "r0" }} onCancel={cancel} onRetry={retry} />);
    expect(screen.getByText(/igni stopped before/)).toBeTruthy();
    expect(screen.getByText("Retry of run r0")).toBeTruthy();
    screen.getByRole("button", { name: "Retry" }).click();
    expect(retry).toHaveBeenCalled();
  });

  it("folds a phase away and back", () => {
    render(<WorkflowRunView run={fromDetail(DETAIL)} now={5000} />);
    const head = screen.getByRole("button", { name: /Find/ });
    expect(screen.getByText("finder")).toBeTruthy();
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("finder")).toBeNull();
  });
});

describe("the input", () => {
  it("is a JSON object or says why not", () => {
    expect(readArgs("")).toEqual({ args: {} });
    expect(readArgs('{"a": 1}')).toEqual({ args: { a: 1 } });
    expect(readArgs("{oops")).toEqual({ error: "The input is not valid JSON." });
    expect("error" in readArgs("[1]")).toBe(true);
    expect("error" in readArgs("null")).toBe(true);
  });
});

describe("approvals", () => {
  const paused: WorkflowApprovalEvent = {
    type: "run_paused",
    run_id: "x",
    requirements: [
      { requirement_id: "q1", tool_name: "shell", details_pending: true },
      { requirement_id: "q2", tool_name: "write" },
    ],
  };

  it("keep a pause, its details, and withdraw it once every call is resolved elsewhere", () => {
    let items = foldApproval([], paused);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 1, runId: "x", state: "pending" });
    items = foldApproval(items, { type: "requirement_details", requirement_id: "q1", details: "ls" });
    expect(items[0].requirements[0]).toMatchObject({ details: "ls", details_pending: false });
    items = foldApproval(items, { type: "requirement_resolved", requirement_id: "q1" });
    expect(items[0].state).toBe("pending");
    items = foldApproval(items, { type: "requirement_resolved", requirement_id: "q2" });
    expect(items[0].state).toBe("withdrawn");
    expect(foldApproval(items, paused)[1].id).toBe(2);
    expect(foldApproval([], { type: "run_paused", run_id: "y", requirements: [] })).toEqual([]);
    expect(markAnswered(foldApproval([], paused), 1)[0].state).toBe("answered");
  });

  it("leave an answered question alone when igni resolves it", () => {
    const answered = markAnswered(foldApproval([], paused), 1);
    expect(foldApproval(answered, { type: "requirement_resolved", requirement_id: "q1" })[0].state).toBe("answered");
  });
});

describe("<Workflows>", () => {
  it("lists workflows and runs, and starts one with its input", async () => {
    const { transport } = fake();
    render(<Workflows transport={transport} layout="full" />);
    fireEvent.click(await screen.findByRole("button", { name: /^review\s*Reviews things/ }));
    const form = screen.getByRole("form", { name: "Start review" });
    expect(within(form).getByText("Check")).toBeTruthy();
    const input = within(form).getByLabelText("Input (a JSON object)");
    fireEvent.change(input, { target: { value: "[1]" } });
    fireEvent.click(within(form).getByRole("button", { name: "Start" }));
    expect((await within(form).findByRole("alert")).textContent).toMatch(/must be a JSON object/);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(transport.run).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '{"topic": "x"}' } });
    fireEvent.click(within(form).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(transport.run).toHaveBeenCalledWith("review", { topic: "x" }));
    expect(await screen.findByRole("article", { name: "Run of review" })).toBeTruthy();
  });

  it("shows why a start was refused", async () => {
    const { transport } = fake({ run: vi.fn(async () => Promise.reject(new Error("no runtime"))) });
    render(<Workflows transport={transport} layout="full" />);
    fireEvent.click(await screen.findByRole("button", { name: /^review\s*Reviews things/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect((await screen.findByRole("alert")).textContent).toBe("no runtime");
  });

  it("follows a run: pushes held during the read are folded in after it", async () => {
    let finish: (d: WorkflowRunDetail) => void = () => undefined;
    const { transport, push } = fake({ getRun: vi.fn(() => new Promise<WorkflowRunDetail>((r) => (finish = r))) });
    render(<Workflows transport={transport} layout="full" />);
    fireEvent.click(await screen.findByRole("button", { name: /^review running/ }));
    push(ev("log", { text: "early" }, 4));
    push(ev("log", { text: "stale" }, 2));
    await act(async () => finish(DETAIL));
    const run = await screen.findByRole("article", { name: "Run of review" });
    fireEvent.click(within(run).getByText("Log (2)"));
    expect(within(run).getByText(/hello\s+early/)).toBeTruthy();
    push(ev("workflow_failed", { error: "broke" }, 5));
    expect((await within(run).findByRole("alert")).textContent).toBe("Run failed: broke");
    expect(screen.getByRole("button", { name: /^review failed/ })).toBeTruthy();
  });

  it("cancels a running run and retries an ended one", async () => {
    const { transport, push } = fake();
    render(<Workflows transport={transport} layout="full" />);
    fireEvent.click(await screen.findByRole("button", { name: /^review running/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(transport.cancel).toHaveBeenCalledWith("r1");
    push(ev("workflow_completed", { status: "cancelled" }, 4));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(transport.retry).toHaveBeenCalledWith("r1"));
    await waitFor(() => expect(transport.getRun).toHaveBeenLastCalledWith("r2"));
  });

  it("offers no Retry when the transport cannot retry", async () => {
    const { transport, push } = fake({ retry: undefined });
    render(<Workflows transport={transport} layout="full" />);
    fireEvent.click(await screen.findByRole("button", { name: /^review running/ }));
    await screen.findByRole("button", { name: "Cancel" });
    push(ev("workflow_failed", { error: "x" }, 4));
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("lists a run it did not know of when its first push arrives", async () => {
    const { transport, push } = fake();
    render(<Workflows transport={transport} layout="full" />);
    await screen.findByRole("button", { name: /^review running/ });
    push(ev("phase_started", { phase_id: "p" }, 1, "new"));
    await waitFor(() => expect(transport.listRuns).toHaveBeenCalledTimes(2));
  });

  it("asks what a workflow's agent waits on, and sends the answer", async () => {
    const { transport, ask } = fake();
    render(<Workflows transport={transport} layout="full" />);
    await screen.findByText("Available");
    ask({ type: "run_paused", run_id: "sess-run", requirements: [{ requirement_id: "q1", tool_name: "shell", friendly_name: "Run a command" }] });
    const waiting = await screen.findByRole("region", { name: "Waiting for you" });
    fireEvent.click(within(waiting).getByRole("button", { name: /Allow once/ }));
    await waitFor(() =>
      expect(transport.approve).toHaveBeenCalledWith("sess-run", [{ requirement_id: "q1", action: "confirm", choice: "once" }]),
    );
    await waitFor(() => expect(screen.queryByRole("region", { name: "Waiting for you" })).toBeNull());
  });

  it("shows no questions when the transport cannot answer them", async () => {
    const { transport } = fake({ approve: undefined });
    render(<Workflows transport={transport} layout="full" />);
    await screen.findByText("Available");
    expect(transport.subscribeApprovals).not.toHaveBeenCalled();
  });

  it("shows one thing at a time when compact, with Back", async () => {
    const { transport } = fake();
    render(<Workflows transport={transport} layout="compact" />);
    fireEvent.click(await screen.findByRole("button", { name: /^review running/ }));
    expect(await screen.findByRole("article", { name: "Run of review" })).toBeTruthy();
    expect(screen.queryByText("Available")).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "review" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to Workflows" }));
    expect(screen.getByText("Available")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^review\s*Reviews things/ }));
    fireEvent.click(screen.getByRole("button", { name: "Back to Workflows" }));
    expect(screen.getByText("Runs")).toBeTruthy();
  });

  it("slides between list and detail when compact, and shows skeletons while it reads", async () => {
    let lists: (v: never[]) => void = () => undefined;
    const { transport } = fake({ listWorkflows: vi.fn(() => new Promise<never[]>((r) => (lists = r))) });
    const { container } = render(<Workflows transport={transport} layout="compact" />);
    expect(screen.getByRole("status", { name: "Reading workflows" })).toBeTruthy();
    await act(async () => lists([]));
    fireEvent.click(await screen.findByRole("button", { name: /^review running/ }));
    expect(container.querySelector(".igni-screen-detail")?.getAttribute("data-enter")).toBe("forward");
    fireEvent.click(screen.getByRole("button", { name: "Back to Workflows" }));
    expect(container.querySelector(".igni-screen-lists")?.getAttribute("data-enter")).toBe("back");
  });

  it("says when listing fails, and when there is nothing", async () => {
    const { transport } = fake({
      listWorkflows: vi.fn(async () => Promise.reject(new Error("offline"))),
      listRuns: vi.fn(async () => []),
    });
    render(<Workflows transport={transport} layout="full" />);
    expect((await screen.findByRole("alert")).textContent).toBe("offline");
    expect(screen.getByText("No runs yet.")).toBeTruthy();
  });

  it("carries the chat's theme and tokens on its root", async () => {
    const { transport } = fake();
    render(<Workflows transport={transport} theme="light" tokens={{ accent: "#0a66ff" }} title="Automations" />);
    const root = screen.getByRole("region", { name: "Automations" });
    expect(root.className).toContain("igni-chat");
    expect(root.getAttribute("data-theme")).toBe("light");
    expect(root.style.getPropertyValue("--igni-chat-accent")).toBe("#0a66ff");
    await screen.findByText("Available");
  });
});
