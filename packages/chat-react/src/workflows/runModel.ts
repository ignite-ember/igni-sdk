/**
 * One workflow run as the screen draws it: read once with `get_workflow_run`,
 * then kept current by folding in the `workflow_event` pushes after its
 * `last_seq`. Adapted from igni-app's `WorkflowRunModel`.
 */

import type {
  WorkflowEventRecord,
  WorkflowPhaseReport,
  WorkflowRunDetail,
  WorkflowRunStatus,
} from "./transport.js";

/** An `agent()` call of the run. */
export interface RunAgent {
  /** The call's id within the run. */
  id: string;
  /** The workflow's own name for the call. */
  label: string;
  /** Where the call stands. */
  status: "running" | "completed" | "failed" | "timeout";
  /** When it started, in epoch ms. */
  startedAt: number;
  /** When it ended, in epoch ms; absent while it runs. */
  endedAt?: number;
  /** Why it failed or timed out. */
  error?: string;
}

/** A phase of the run, with its calls. */
export interface RunPhase {
  /** The phase's id within the run. */
  id: string;
  /** The phase's title, as the workflow named it. */
  title: string;
  /** Where the phase stands. */
  status: WorkflowPhaseReport["state"];
  /** When it started, in epoch ms. */
  startedAt: number;
  /** When it ended, in epoch ms; absent while it runs. */
  endedAt?: number;
  /** The calls made in it, in order. */
  agents: RunAgent[];
}

/** The run, folded. */
export interface RunState {
  /** The run's `workflow_run_id`. */
  id: string;
  /** The workflow's name. */
  name: string;
  /** Where the run stands. */
  status: WorkflowRunStatus;
  /** When it started, in epoch ms. */
  startedAt: number;
  /** When it ended, in epoch ms; absent while it runs. */
  endedAt?: number;
  /** The input it was started with. */
  args: Record<string, unknown>;
  /** The phases it entered, in order, each with its calls. */
  phases: RunPhase[];
  /** Calls made outside any phase. */
  loose: RunAgent[];
  /** The lines it logged, in order. */
  logs: string[];
  /** What it returned, once it completed. */
  result?: unknown;
  /** Why it failed, once it failed. */
  error?: string;
  /** The run this one tries again, when it is a retry. */
  retryOf?: string;
  /** The only secrets the run got; absent: every secret the VM holds. */
  secrets?: string[];
  /** `run_seq` of the last event folded in. */
  lastSeq: number;
}

const ENDED: ReadonlySet<WorkflowRunStatus> = new Set(["completed", "failed", "cancelled", "interrupted"]);

/** Whether a run has ended. */
export function isEnded(status: WorkflowRunStatus): boolean {
  return ENDED.has(status);
}

/** Whether a run may be tried again (it failed, was cancelled or interrupted). */
export function isRetryable(status: WorkflowRunStatus): boolean {
  return status === "failed" || status === "cancelled" || status === "interrupted";
}

function optional(value: number | null | undefined): number | undefined {
  return value === null || value === undefined ? undefined : value;
}

/** The run a `get_workflow_run` report describes. */
export function fromDetail(detail: WorkflowRunDetail): RunState {
  const phases: RunPhase[] = (detail.phases ?? []).map((p) => ({
    id: p.phase_id,
    title: p.title,
    status: p.state,
    startedAt: p.started_at,
    endedAt: optional(p.ended_at),
    agents: [],
  }));
  const loose: RunAgent[] = [];
  for (const call of detail.agent_calls ?? []) {
    const agent: RunAgent = {
      id: call.id,
      label: call.label,
      status: call.state,
      startedAt: call.started_at,
      endedAt: optional(call.ended_at),
      error: call.error || undefined,
    };
    const phase = phases.find((p) => p.id === call.phase_id);
    if (phase) phase.agents.push(agent);
    else loose.push(agent);
  }
  return {
    id: detail.workflow_run_id,
    name: detail.name,
    status: detail.state,
    startedAt: detail.started_at,
    endedAt: optional(detail.ended_at),
    args: detail.args ?? {},
    phases,
    loose,
    logs: (detail.logs ?? []).map((l) => l.text),
    result: detail.result ?? undefined,
    error: detail.error || undefined,
    retryOf: detail.retry_of || undefined,
    ...(detail.secrets ? { secrets: detail.secrets } : {}),
    lastSeq: detail.last_seq ?? 0,
  };
}

function record(payload: unknown): Record<string, unknown> {
  return payload !== null && typeof payload === "object" && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : {};
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function mapAgents(state: RunState, id: string, patch: (a: RunAgent) => RunAgent): RunState {
  return {
    ...state,
    phases: state.phases.map((p) => ({ ...p, agents: p.agents.map((a) => (a.id === id ? patch(a) : a)) })),
    loose: state.loose.map((a) => (a.id === id ? patch(a) : a)),
  };
}

/** The run with one push folded in; a push of another run, or one already folded, changes nothing. */
export function applyEvent(state: RunState, event: WorkflowEventRecord): RunState {
  if (event.workflow_run_id !== state.id) return state;
  const seq = event.run_seq ?? 0;
  if (seq > 0 && seq <= state.lastSeq) return state;
  const next: RunState = { ...state, lastSeq: Math.max(state.lastSeq, seq) };
  const p = record(event.payload);
  switch (event.type) {
    case "phase_started":
      return {
        ...next,
        phases: [
          ...next.phases,
          { id: str(p.phase_id), title: str(p.title, "(unnamed phase)"), status: "running", startedAt: event.ts, agents: [] },
        ],
      };
    case "phase_completed": {
      const status = oneOf(p.status, ["completed", "failed", "cancelled"] as const, "completed");
      return {
        ...next,
        phases: next.phases.map((ph) => (ph.id === str(p.phase_id) ? { ...ph, status, endedAt: event.ts } : ph)),
      };
    }
    case "agent_started": {
      const agent: RunAgent = { id: str(p.id), label: str(p.label, "agent"), status: "running", startedAt: event.ts };
      const phaseId = str(p.phase_id);
      if (next.phases.some((ph) => ph.id === phaseId)) {
        return {
          ...next,
          phases: next.phases.map((ph) => (ph.id === phaseId ? { ...ph, agents: [...ph.agents, agent] } : ph)),
        };
      }
      return { ...next, loose: [...next.loose, agent] };
    }
    case "agent_completed": {
      const status = oneOf(p.status, ["completed", "failed", "timeout"] as const, "completed");
      const error = typeof p.error === "string" && p.error ? p.error : undefined;
      return mapAgents(next, str(p.id), (a) => ({ ...a, status, endedAt: event.ts, error }));
    }
    case "log":
      return { ...next, logs: [...next.logs, str(p.text)] };
    case "workflow_completed":
      return {
        ...next,
        status: oneOf(p.status, ["completed", "failed", "cancelled"] as const, "completed"),
        endedAt: event.ts,
        result: p.result,
      };
    case "workflow_failed":
      return {
        ...next,
        status: oneOf(p.status, ["failed", "cancelled"] as const, "failed"),
        endedAt: event.ts,
        error: str(p.error, "workflow failed"),
      };
    default:
      return next;
  }
}
