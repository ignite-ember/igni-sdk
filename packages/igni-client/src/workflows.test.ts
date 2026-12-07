// A workflow run is read back and followed from any point, across a dropped socket
// (customer report D, FR1: a client that attached late saw nothing of the 32 minutes
// before it). `FakeIgni.workflows` plays the runs as igni keeps them.

import { afterEach, describe, expect, it } from "vitest";

import { Backoff } from "./backoff.js";
import { IgniClient } from "./client.js";
import { MethodFailed } from "./errors.js";
import type { WorkflowEventRecord } from "./models.generated.js";
import { Fleet, Local } from "./targets.js";
import { FakeIgni } from "./testing/fakeIgni.js";

let fake: FakeIgni;

afterEach(async () => {
  await fake.close();
});

async function until(condition: () => boolean, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("condition never held");
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** What the customer's run had said before the second client attached. */
function first32Minutes(sessionId: string): string {
  const runId = fake.workflows.start("nightly", { sessionId, args: { branch: "main" } });
  fake.workflows.emit(runId, "workflow_started", { args: { branch: "main" } });
  fake.workflows.emit(runId, "phase_started", { phase_id: "p1", title: "Prepare" });
  fake.workflows.emit(runId, "log", { phase_id: "p1", text: "cloning main" });
  fake.workflows.emit(runId, "agent_started", { id: "req_a", label: "triage", agent: "reviewer", phase_id: "p1" });
  return runId;
}

async function local(): Promise<IgniClient> {
  fake = new FakeIgni();
  await fake.start();
  return new IgniClient(new Local({ url: fake.wsUrl })).connect();
}

function collect(gen: AsyncGenerator<WorkflowEventRecord>, into: WorkflowEventRecord[]): Promise<void> {
  return (async () => {
    for await (const record of gen) into.push(record);
  })();
}

describe("a workflow run read back and followed", () => {
  it("reads the phase and the call a late client never heard of", async () => {
    const igni = await local();
    const runId = first32Minutes("s-ci");
    const session = await igni.sessions.open("s-ci");

    const run = await session.workflows.get(runId);
    const runs = await session.workflows.runs();

    expect([run.name, run.state, run.current_phase, run.last_seq]).toEqual(["nightly", "running", "Prepare", 4]);
    expect(run.agent_calls.map((c) => [c.label, c.agent, c.state])).toEqual([["triage", "reviewer", "running"]]);
    expect(run.logs.map((l) => l.text)).toEqual(["cloning main"]);
    expect(runs.map((r) => [r.workflow_run_id, r.state])).toEqual([[runId, "running"]]);
    await igni.close();
  });

  it("follows what came before, then what comes next, each once", async () => {
    const igni = await local();
    const runId = first32Minutes("s-ci");
    const session = await igni.sessions.open("s-ci");
    const seen: WorkflowEventRecord[] = [];
    const following = collect(session.workflows.follow(runId), seen);
    await until(() => seen.length === 4);

    fake.workflows.emit(runId, "agent_completed", { id: "req_a", status: "completed" });
    fake.workflows.finish(runId, { flaky: 3 });
    await following;

    expect(seen.map((r) => r.run_seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(seen[5].type).toBe("workflow_completed");
    await igni.close();
  });

  it("follows from a report's last_seq and fills a push that skipped a number", async () => {
    const igni = await local();
    const runId = first32Minutes("s-ci");
    const session = await igni.sessions.open("s-ci");
    const report = await session.workflows.get(runId);
    const seen: WorkflowEventRecord[] = [];
    const following = collect(session.workflows.follow(runId, { since: report.last_seq }), seen);
    await new Promise((r) => setTimeout(r, 50));

    fake.workflows.emit(runId, "log", { text: "lost" }, { push: false });
    fake.workflows.fail(runId, "boom");
    await following;

    expect(seen.map((r) => [r.run_seq, r.type])).toEqual([
      [5, "log"],
      [6, "workflow_failed"],
    ]);
    await igni.close();
  });

  it("ends once what was kept is read for a run igni lost", async () => {
    const igni = await local();
    const runId = first32Minutes("s-ci");
    fake.workflows.interrupt(runId);
    const session = await igni.sessions.open("s-ci");

    const seen: WorkflowEventRecord[] = [];
    await collect(session.workflows.follow(runId), seen);
    const page = await session.workflows.events(runId, 2);

    expect(seen.map((r) => r.run_seq)).toEqual([1, 2, 3, 4]);
    expect([page.events.map((e) => e.run_seq), page.more, page.state]).toEqual([[3, 4], false, "interrupted"]);
    await igni.close();
  });

  it("throws MethodFailed for a run the session does not have", async () => {
    const igni = await local();
    const session = await igni.sessions.create();

    await expect(session.workflows.get("wf_nope")).rejects.toBeInstanceOf(MethodFailed);
    await expect(collect(session.workflows.follow("wf_nope"), [])).rejects.toThrow(/no workflow run 'wf_nope'/);
    await igni.close();
  });

  it("reads back what a dropped socket missed, repeating nothing", async () => {
    fake = new FakeIgni();
    await fake.start();
    const igni = await new IgniClient(new Fleet(fake.httpUrl, { auth: { token: async () => "t" } }), {
      backoff: new Backoff({ first: 0.05, attempts: 8 }),
    }).connect();
    const session = await igni.sessions.create();
    const runId = first32Minutes(session.id);
    const seen: WorkflowEventRecord[] = [];
    const following = collect(session.workflows.follow(runId), seen);
    await until(() => seen.length === 4);

    // The line drops; the run goes on while nobody hears it.
    for (const ws of fake.sockets) ws.close(1011, "igni keeps going away");
    fake.workflows.emit(runId, "log", { text: "while away 1" }, { push: false });
    fake.workflows.emit(runId, "log", { text: "while away 2" }, { push: false });
    await until(() => seen.length === 6);
    fake.workflows.finish(runId, null);
    await following;

    expect(seen.map((r) => r.run_seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(seen.slice(4, 6).map((r) => r.payload.text)).toEqual(["while away 1", "while away 2"]);
    expect(fake.connections).toBe(2);
    await igni.close();
  });
  it("goes on when igni moves, and ends a run that did not survive it", async () => {
    fake = new FakeIgni();
    await fake.start();
    const igni = await new IgniClient(new Fleet(fake.httpUrl, { auth: { token: async () => "t" } }), {
      backoff: new Backoff({ first: 0.05, attempts: 8 }),
    }).connect();
    const session = await igni.sessions.create();
    const runId = first32Minutes(session.id);
    const seen: WorkflowEventRecord[] = [];
    const following = collect(session.workflows.follow(runId), seen);
    await until(() => seen.length === 4);

    fake.workflows.emit(runId, "log", { text: "just before" }, { push: false });
    fake.workflows.interrupt(runId);
    fake.move();
    await following;

    expect(seen.map((r) => r.run_seq)).toEqual([1, 2, 3, 4, 5]);
    expect((await session.workflows.get(runId)).state).toBe("interrupted");
    await igni.close();
  });
});
