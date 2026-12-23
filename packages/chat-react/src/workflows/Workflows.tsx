"use client";
/**
 * The workflows screen: the workflows a session can run, its runs, and one
 * run live, with its approval questions answered in place. Side by side when
 * wide; one at a time, the open one named in the header, when compact.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { ApprovalCard } from "../items/ApprovalCard.js";
import type { ApprovalDecision } from "../events.js";
import type { ApprovalItem } from "../model.js";
import { Button } from "../page/Button.js";
import { WorkflowIcon } from "../Icons.js";
import { EmptyNote, RefreshButton, ScreenState, Skeleton, ErrorNote, formatWhen, messageOf, StatusPill } from "../screens/parts.js";
import { ScreenFrame, type ScreenLook } from "../screens/ScreenFrame.js";
import { foldApproval, markAnswered } from "./approvals.js";
import { applyEvent, fromDetail, type RunState } from "./runModel.js";
import { StartWorkflowForm } from "./StartWorkflowForm.js";
import type { WorkflowEventRecord, WorkflowInfo, WorkflowRunSummary, WorkflowsTransport } from "./transport.js";
import { WorkflowRunView } from "./WorkflowRunView.js";

/** The workflows screen's props: its transport, title and look. */
export interface WorkflowsProps extends ScreenLook {
  /** The way to igni's workflow RPCs, through the host's backend. */
  transport: WorkflowsTransport;
  /** The screen's heading; "Workflows" by default. */
  title?: string;
}

type View = { kind: "none" } | { kind: "start"; name: string } | { kind: "run"; id: string };

const NONE: View = { kind: "none" };

/** The pushes of runs whose report is still being read, held until it arrives. */
type Held = Map<string, WorkflowEventRecord[]>;

/** igni's workflows: start one, watch it, cancel or retry it, answer what it asks. */
export function Workflows({ transport, title = "Workflows", ...look }: WorkflowsProps) {
  const [workflows, setWorkflows] = useState<WorkflowInfo[] | null>(null);
  const [runs, setRuns] = useState<WorkflowRunSummary[] | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<View>(NONE);
  const [run, setRun] = useState<RunState | null>(null);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [now, setNow] = useState(() => Date.now());
  // Which way the last move went, into a detail or back to the lists; it picks the compact entrance.
  const [nav, setNav] = useState<"forward" | "back">("forward");
  const go = (next: View) => {
    setNav(next.kind === "none" ? "back" : "forward");
    setView(next);
  };
  const [secretNames, setSecretNames] = useState<string[] | undefined>(undefined);

  // The VM's secret names, once: a run's secrets choice is offered only when the host lists them.
  useEffect(() => {
    if (!transport.listSecretNames) return;
    let live = true;
    transport.listSecretNames().then(
      (names) => live && setSecretNames(names),
      () => live && setSecretNames(undefined),
    );
    return () => {
      live = false;
    };
  }, [transport]);
  const held = useRef<Held>(new Map());
  const selected = view.kind === "run" ? view.id : "";

  const refreshRuns = useCallback(async () => {
    try {
      setRuns(await transport.listRuns());
    } catch (e) {
      setError(messageOf(e));
    }
  }, [transport]);

  useEffect(() => {
    let live = true;
    transport.listWorkflows().then(
      (list) => live && setWorkflows(list),
      (e) => live && setError(messageOf(e)),
    );
    void refreshRuns();
    return () => {
      live = false;
    };
  }, [transport, refreshRuns]);

  // Each push: into the open run (or held until its report is read), and into the list.
  useEffect(() => {
    return transport.subscribe((event) => {
      setRun((current) => {
        if (current && current.id === event.workflow_run_id) return applyEvent(current, event);
        const waiting = held.current.get(event.workflow_run_id);
        if (waiting) waiting.push(event);
        return current;
      });
      setRuns((list) => {
        if (!list) return list;
        const known = list.some((r) => r.workflow_run_id === event.workflow_run_id);
        if (!known) {
          void refreshRuns();
          return list;
        }
        if (event.type !== "workflow_completed" && event.type !== "workflow_failed") return list;
        const payload = (event.payload ?? {}) as { status?: WorkflowRunSummary["state"] };
        const state = payload.status ?? (event.type === "workflow_failed" ? "failed" : "completed");
        return list.map((r) => (r.workflow_run_id === event.workflow_run_id ? { ...r, state, ended_at: event.ts } : r));
      });
    });
  }, [transport, refreshRuns]);

  useEffect(() => {
    if (!transport.subscribeApprovals || !transport.approve) return;
    return transport.subscribeApprovals((event) => setApprovals((items) => foldApproval(items, event)));
  }, [transport]);

  // Read the open run's report; pushes that came meanwhile are folded in after it.
  useEffect(() => {
    if (!selected) {
      setRun(null);
      return;
    }
    let live = true;
    held.current.set(selected, []);
    setRun(null);
    transport.getRun(selected).then(
      (detail) => {
        if (!live) return;
        const early = held.current.get(selected) ?? [];
        held.current.delete(selected);
        setRun(early.reduce(applyEvent, fromDetail(detail)));
      },
      (e) => {
        held.current.delete(selected);
        if (live) setError(messageOf(e));
      },
    );
    return () => {
      live = false;
      held.current.delete(selected);
    };
  }, [transport, selected]);

  const running = run?.status === "running";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  const act = async (work: () => Promise<unknown>) => {
    setError("");
    try {
      await work();
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const start = async (name: string, args: Record<string, unknown>, secrets?: string[] | null) => {
    const started = secrets === undefined ? await transport.run(name, args) : await transport.run(name, args, { secrets });
    setView({ kind: "run", id: started.workflow_run_id });
    void refreshRuns();
  };

  const retry = transport.retry
    ? () =>
        act(async () => {
          const started = await transport.retry!(selected);
          setView({ kind: "run", id: started.workflow_run_id });
          void refreshRuns();
        })
    : undefined;

  const decide = (item: ApprovalItem) => (decisions: ApprovalDecision[]) =>
    void act(async () => {
      await transport.approve!(item.runId, decisions);
      setApprovals((items) => markAnswered(items, item.id, decisions));
    });

  const pending = approvals.filter((a) => a.state === "pending");
  const startWorkflow = view.kind === "start" ? workflows?.find((w) => w.name === view.name) : undefined;

  const lists = (
    <div className="igni-screen-lists" data-enter={nav}>
      <section aria-label="Available workflows" className="igni-screen-section">
        <h3 className="igni-screen-subtitle">Available</h3>
        {workflows === null && !error && <Skeleton label="Reading workflows" />}
        {workflows?.length === 0 && <EmptyNote>No workflows in this workspace.</EmptyNote>}
        <ul className="igni-screen-list">
          {workflows?.map((w) => (
            <li key={w.path || w.name}>
              <button
                type="button"
                className="igni-screen-item"
                aria-current={view.kind === "start" && view.name === w.name ? "true" : undefined}
                onClick={() => go({ kind: "start", name: w.name })}
              >
                <span className="igni-screen-item-title">{w.name}</span>
                {w.description && <span className="igni-screen-item-sub">{w.description}</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Runs" className="igni-screen-section">
        <h3 className="igni-screen-subtitle">Runs</h3>
        {runs === null && !error && <Skeleton label="Reading runs" />}
        {runs?.length === 0 && <EmptyNote>No runs yet.</EmptyNote>}
        <ul className="igni-screen-list">
          {runs?.map((r) => (
            <li key={r.workflow_run_id}>
              <button
                type="button"
                className="igni-screen-item"
                aria-current={selected === r.workflow_run_id ? "true" : undefined}
                onClick={() => go({ kind: "run", id: r.workflow_run_id })}
              >
                <span className="igni-screen-item-title">
                  <span>{r.name}</span> <StatusPill status={r.state} />
                </span>
                <span className="igni-screen-item-sub">{formatWhen(r.started_at)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );

  const back = () => go(NONE);
  const opened =
    view.kind === "start" ? startWorkflow?.name : view.kind === "run" ? (run?.name ?? runs?.find((r) => r.workflow_run_id === view.id)?.name) : undefined;
  const nested =
    view.kind === "none"
      ? null
      : {
          title: opened ?? title,
          subtitle: view.kind === "start" ? "Start a workflow" : undefined,
          backLabel: `Back to ${title}`,
          onBack: back,
        };

  return (
    <ScreenFrame
      title={title}
      {...look}
      nested={(compact) => (compact ? nested : null)}
      actions={<RefreshButton onClick={() => void refreshRuns()} />}
    >
      {(compact) => {
        const detail =
          view.kind === "start" && startWorkflow ? (
            <StartWorkflowForm
              workflow={startWorkflow}
              onStart={(args, secrets) => start(startWorkflow.name, args, secrets)}
              secretNames={secretNames}
            />
          ) : view.kind === "run" ? (
            run ? (
              <WorkflowRunView
                run={run}
                now={now}
                onCancel={() => void act(() => transport.cancel(run.id))}
                onRetry={retry}
              />
            ) : (
              <Skeleton label="Reading the run" rows={4} />
            )
          ) : (
            <ScreenState icon={<WorkflowIcon size={28} />}>Pick a workflow to start, or a run to follow.</ScreenState>
          );
        return (
          <>
            {error && <ErrorNote>{error}</ErrorNote>}
            {compact ? (
              view.kind === "none" ? lists : <div className="igni-screen-detail" data-enter="forward">{detail}</div>
            ) : (
              <div className="igni-screen-split">
                {lists}
                <div className="igni-screen-detail">{detail}</div>
              </div>
            )}
            {pending.length > 0 && (
              <section aria-label="Waiting for you" className="igni-screen-section igni-screen-approvals">
                <h3 className="igni-screen-subtitle">Waiting for you</h3>
                {pending.map((item) => (
                  <ApprovalCard key={item.id} item={item} onDecide={decide(item)} />
                ))}
              </section>
            )}
          </>
        );
      }}
    </ScreenFrame>
  );
}
