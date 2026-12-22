"use client";
/**
 * One workflow run, live: its status, phases with their agent calls, the
 * lines it logged and its result, with Cancel while it runs and Retry once it
 * failed, was cancelled or interrupted. Adapted from igni-app's `WorkflowRun`.
 */

import { useState } from "react";

import { ChevronIcon } from "../Icons.js";
import { Button } from "../page/Button.js";
import { formatDuration, StatusPill } from "../screens/parts.js";
import { isRetryable, type RunAgent, type RunPhase, type RunState } from "./runModel.js";

/** A run view's props: the run, and what its buttons do. */
export interface WorkflowRunViewProps {
  /** The run, folded from its report and pushes. */
  run: RunState;
  /** Stop the run; left out, there is no Cancel. */
  onCancel?: () => void;
  /** Run it again from the top; left out, there is no Retry. */
  onRetry?: () => void;
  /** The current time in epoch ms, for the elapsed time of what is still running. */
  now?: number;
}

function elapsed(startedAt: number, endedAt: number | undefined, now: number): string {
  return formatDuration((endedAt ?? now) - startedAt);
}

function AgentRow({ agent, now }: { agent: RunAgent; now: number }) {
  return (
    <li className="igni-wf-agent" data-status={agent.status}>
      <span className="igni-wf-agent-label" title={agent.label}>
        {agent.label}
      </span>
      <StatusPill status={agent.status} />
      <span className="igni-wf-time">{elapsed(agent.startedAt, agent.endedAt, now)}</span>
      {agent.error && <span className="igni-wf-agent-error">{agent.error}</span>}
    </li>
  );
}

function PhaseRow({ phase, now }: { phase: RunPhase; now: number }) {
  const [open, setOpen] = useState(true);
  return (
    <li className="igni-wf-phase" data-status={phase.status}>
      <button type="button" className="igni-wf-phase-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronIcon size={12} down={open} />
        <span className="igni-wf-phase-title">{phase.title}</span>
        <StatusPill status={phase.status} />
        <span className="igni-wf-time">{elapsed(phase.startedAt, phase.endedAt, now)}</span>
      </button>
      {open &&
        (phase.agents.length === 0 ? (
          <p className="igni-screen-empty">No agent calls yet.</p>
        ) : (
          <ul className="igni-wf-agents">
            {phase.agents.map((a) => (
              <AgentRow key={a.id} agent={a} now={now} />
            ))}
          </ul>
        ))}
    </li>
  );
}

/** A workflow run as it goes. */
export function WorkflowRunView({ run, onCancel, onRetry, now = Date.now() }: WorkflowRunViewProps) {
  const running = run.status === "running";
  const argKeys = Object.keys(run.args);
  const calls = [...run.phases.flatMap((p) => p.agents), ...run.loose];
  const done = calls.filter((a) => a.status !== "running").length;
  return (
    <article className="igni-wf-run" data-status={run.status} aria-label={`Run of ${run.name}`}>
      <header className="igni-wf-run-head">
        <h3 className="igni-wf-run-name">{run.name}</h3>
        <StatusPill status={run.status} />
        <span className="igni-wf-time">{elapsed(run.startedAt, run.endedAt, now)}</span>
        <span className="igni-wf-run-actions">
          {running && onCancel && (
            <Button variant="secondary" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          )}
          {isRetryable(run.status) && onRetry && (
            <Button variant="primary" size="sm" onClick={onRetry}>
              Retry
            </Button>
          )}
        </span>
      </header>
      {calls.length > 0 && (
        <div
          className="igni-wf-progress"
          role="progressbar"
          aria-label="Agent calls finished"
          aria-valuemin={0}
          aria-valuemax={calls.length}
          aria-valuenow={done}
          data-status={run.status}
        >
          <span className="igni-wf-progress-fill" style={{ transform: `scaleX(${done / calls.length})` }} />
        </div>
      )}
      {run.retryOf && <p className="igni-screen-note">Retry of run {run.retryOf}</p>}
      {run.secrets && (
        <p className="igni-screen-note igni-wf-secrets">
          {run.secrets.length ? `Secrets: ${run.secrets.join(", ")}` : "No secrets"}
        </p>
      )}
      {run.status === "failed" && run.error && (
        <p className="igni-screen-error" role="alert">
          Run failed: {run.error}
        </p>
      )}
      {run.status === "interrupted" && (
        <p className="igni-screen-note">igni stopped before this run reported an end.</p>
      )}
      {argKeys.length > 0 && (
        <details className="igni-wf-block">
          <summary>Input</summary>
          <pre>{JSON.stringify(run.args, null, 2)}</pre>
        </details>
      )}
      <ol className="igni-wf-phases">
        {run.phases.map((p) => (
          <PhaseRow key={p.id} phase={p} now={now} />
        ))}
      </ol>
      {run.loose.length > 0 && (
        <ul className="igni-wf-agents">
          {run.loose.map((a) => (
            <AgentRow key={a.id} agent={a} now={now} />
          ))}
        </ul>
      )}
      {run.phases.length === 0 && run.loose.length === 0 && running && (
        <p className="igni-screen-empty">Starting…</p>
      )}
      {run.logs.length > 0 && (
        <details className="igni-wf-block">
          <summary>Log ({run.logs.length})</summary>
          <pre className="igni-wf-log">{run.logs.join("\n")}</pre>
        </details>
      )}
      {run.result !== undefined && run.result !== null && (
        <details className="igni-wf-block" open>
          <summary>Result</summary>
          <pre>{typeof run.result === "string" ? run.result : JSON.stringify(run.result, null, 2)}</pre>
        </details>
      )}
    </article>
  );
}
