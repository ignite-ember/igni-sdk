// Workflow runs as igni keeps them: each event numbered, kept, and pushed to
// every client attached. A test starts a run (`start()`, also from its own
// `run_workflow` answer), says what it does (`emit()`, `finish()`, `fail()`,
// `interrupt()`), and clients attached later read what came before through
// `get_workflow_run`, `list_workflow_runs` and `list_workflow_events`.

type Ev = Record<string, unknown>;
type Json = unknown;

const LAST = new Set(["workflow_completed", "workflow_failed"]);
/** The most events igni returns in one `list_workflow_events`. */
const EVENTS_PER_PAGE = 1000;

const text = (payload: Ev, key: string): string => (typeof payload[key] === "string" ? (payload[key] as string) : "");
const maybeText = (payload: Ev, key: string): string | null =>
  typeof payload[key] === "string" ? (payload[key] as string) : null;
const num = (payload: Ev, key: string): number | null =>
  typeof payload[key] === "number" ? Math.trunc(payload[key] as number) : null;

/** One run: its records in order, and whether its process still goes. */
export class FakeWorkflowRun {
  readonly records: Ev[] = [];
  /** Whether its process still goes: `false` once it ended or igni lost it. */
  live = true;
  cancelling = false;
  readonly startedAt = Date.now();

  constructor(
    readonly runId: string,
    readonly name: string,
    readonly sessionId: string,
    readonly args: Record<string, Json>,
  ) {}

  get lastSeq(): number {
    return this.records.length ? (this.records[this.records.length - 1].run_seq as number) : 0;
  }

  state(): string {
    const last = this.records[this.records.length - 1];
    if (last && LAST.has(String(last.type))) {
      if (last.type === "workflow_failed") return "failed";
      return (last.payload as Ev).status === "cancelled" ? "cancelled" : "completed";
    }
    if (this.live) return this.cancelling ? "cancelling" : "running";
    return "interrupted";
  }

  /** The run folded as igni folds it. */
  detail(): Ev {
    const phases = new Map<string, Ev>();
    const calls = new Map<string, Ev>();
    const logs: Ev[] = [];
    let endedAt: number | null = null;
    let result: Json = null;
    let error = "";
    let duration: number | null = null;
    for (const record of this.records) {
      const payload = record.payload as Ev;
      const ts = record.ts as number;
      switch (record.type) {
        case "phase_started":
          phases.set(text(payload, "phase_id"), {
            phase_id: text(payload, "phase_id"),
            title: text(payload, "title"),
            state: "running",
            started_at: ts,
            ended_at: null,
            duration_ms: null,
          });
          break;
        case "phase_completed": {
          const phase = phases.get(text(payload, "phase_id"));
          if (phase) Object.assign(phase, { state: text(payload, "status") || "completed", ended_at: ts, duration_ms: num(payload, "duration_ms") });
          break;
        }
        case "agent_started":
          calls.set(text(payload, "id"), {
            id: text(payload, "id"),
            label: text(payload, "label") || "agent",
            agent: maybeText(payload, "agent"),
            phase_id: maybeText(payload, "phase_id"),
            state: "running",
            started_at: ts,
            ended_at: null,
            duration_ms: null,
            prompt_preview: text(payload, "prompt_preview"),
            result: "",
            result_truncated: false,
            error: "",
          });
          break;
        case "agent_completed": {
          const call = calls.get(text(payload, "id"));
          if (call)
            Object.assign(call, {
              state: text(payload, "status") || "failed",
              ended_at: ts,
              duration_ms: num(payload, "duration_ms"),
              result: text(payload, "result"),
              result_truncated: payload.result_truncated === true,
              error: text(payload, "error"),
            });
          break;
        }
        case "log":
          logs.push({ ts, text: text(payload, "text"), phase_id: maybeText(payload, "phase_id") });
          break;
        case "workflow_completed":
        case "workflow_failed":
          endedAt = ts;
          result = payload.result ?? null;
          error = text(payload, "error");
          duration = num(payload, "duration_ms");
          break;
      }
    }
    const state = this.state();
    const going = [...phases.values()].filter((p) => p.state === "running");
    return {
      workflow_run_id: this.runId,
      name: this.name,
      state,
      started_at: this.records.length ? this.records[0].ts : this.startedAt,
      ended_at: endedAt,
      current_phase: going.length && (state === "running" || state === "cancelling") ? going[going.length - 1].title : null,
      last_seq: this.lastSeq,
      args: this.args,
      phases: [...phases.values()],
      agent_calls: [...calls.values()],
      logs,
      result,
      error,
      duration_ms: duration,
    };
  }

  summary(): Ev {
    const d = this.detail();
    return {
      workflow_run_id: d.workflow_run_id,
      name: d.name,
      state: d.state,
      started_at: d.started_at,
      ended_at: d.ended_at,
      current_phase: d.current_phase,
      last_seq: d.last_seq,
    };
  }
}

/** The workflow runs igni keeps, and the calls that read them. */
export class FakeWorkflows {
  static readonly METHODS = new Set([
    "get_workflow_run",
    "list_workflow_runs",
    "list_workflow_events",
  ]);

  /** Every run, by id, in the order started. */
  readonly runs = new Map<string, FakeWorkflowRun>();
  private next = 0;

  constructor(private readonly broadcast: (ev: Ev) => void) {}

  /** A run that has started and said nothing yet; returns its id. */
  start(name = "nightly", opts: { sessionId?: string; args?: Record<string, Json>; runId?: string } = {}): string {
    const runId = opts.runId ?? `wf_${(this.next += 1)}`;
    this.runs.set(runId, new FakeWorkflowRun(runId, name, opts.sessionId ?? "s-1", { ...(opts.args ?? {}) }));
    return runId;
  }

  /** The run records an event: numbered, kept, and pushed — unless `push` is false, as a lost frame. */
  emit(runId: string, type: string, payload: Ev = {}, opts: { push?: boolean } = {}): Ev {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`no run ${runId}`);
    const record = {
      workflow_run_id: runId,
      name: run.name,
      ts: Date.now(),
      seq: run.records.length,
      run_seq: run.lastSeq + 1,
      type,
      payload: { ...payload },
    };
    run.records.push(record);
    if (LAST.has(type)) run.live = false;
    if (opts.push !== false) {
      this.broadcast({ type: "push_notification", channel: "workflow_event", payload: record, session_id: run.sessionId });
    }
    return record;
  }

  /** The run ends, returning `result`. */
  finish(runId: string, result: Json = null): Ev {
    return this.emit(runId, "workflow_completed", { status: "completed", result });
  }

  /** The run fails with `error`. */
  fail(runId: string, error: string): Ev {
    return this.emit(runId, "workflow_failed", { error });
  }

  /** igni stops before the run reported an end: it reads as `interrupted` from now on. */
  interrupt(runId: string): void {
    const run = this.runs.get(runId);
    if (run) run.live = false;
  }

  plays(method: string): boolean {
    return FakeWorkflows.METHODS.has(method);
  }

  /** igni's answer to one of the workflow calls: the result, or `{ error, code }`. */
  answer(method: string, args: Ev, sessionId: string): unknown {
    const session = sessionId || "s-1";
    const of = (id: unknown): FakeWorkflowRun | undefined => {
      const run = this.runs.get(String(id ?? ""));
      return run && run.sessionId === session ? run : undefined;
    };
    const notFound = (id: unknown) => ({ error: `this session has no workflow run '${String(id)}'`, code: "not_found" });
    switch (method) {
      case "get_workflow_run": {
        const run = of(args.workflow_run_id);
        return run ? run.detail() : notFound(args.workflow_run_id);
      }
      case "list_workflow_runs": {
        return [...this.runs.values()]
          .filter((r) => r.sessionId === session)
          .reverse()
          .map((r) => r.summary());
      }
      default: {
        const run = of(args.workflow_run_id);
        if (!run) return notFound(args.workflow_run_id);
        const since = typeof args.since === "number" ? args.since : 0;
        const later = run.records.filter((r) => (r.run_seq as number) > since);
        const page = later.slice(0, EVENTS_PER_PAGE);
        return { workflow_run_id: run.runId, events: page, state: run.state(), last_seq: run.lastSeq, more: later.length > page.length };
      }
    }
  }
}
