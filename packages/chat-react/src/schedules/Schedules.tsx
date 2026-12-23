"use client";
/**
 * The schedules screen: a session's scheduled tasks, filtered and searched,
 * one task with its runs, and the form that makes or changes one. Adapted
 * from igni-app's `SchedulePanel`, with the create, edit, delete and run-now
 * the scheduler's RPCs allow a program.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { PlainMarkdown } from "../markdown/PlainMarkdown.js";
import { Button } from "../page/Button.js";
import { ScheduleIcon } from "../Icons.js";
import { EmptyNote, ScreenState, Skeleton, ErrorNote, formatRepeat, formatWhen, messageOf, StatusPill } from "../screens/parts.js";
import { ScreenFrame, type ScreenLook } from "../screens/ScreenFrame.js";
import { ScreenTabs } from "../screens/ScreenTabs.js";
import { ScheduleForm } from "./ScheduleForm.js";
import type { ScheduledRunInfo, ScheduledTaskInfo, ScheduledTaskSpec, SchedulesTransport } from "./transport.js";

/** The schedules screen's props: its transport, the workflows a task may start, and its look. */
export interface SchedulesProps extends ScreenLook {
  /** The way to igni's scheduler RPCs, through the host's backend. */
  transport: SchedulesTransport;
  /** Workflow names a task may start; left out, a name is typed. */
  workflows?: readonly string[];
  /** How often the list is read again, in ms; 0 never. 5,000 by default. */
  refreshEveryMs?: number;
  /** The screen's heading; "Scheduled tasks" by default. */
  title?: string;
  /** The approvals modes the form offers a task (`default` Ask, `dontAsk` Strict); never Auto. */
  allowedModes?: readonly string[];
}

/** Which tasks the list shows. */
export type TaskFilter = "active" | "all" | "completed" | "failed" | "cancelled";

const FILTERS: ReadonlyArray<{ key: TaskFilter; label: string }> = [
  { key: "active", label: "Active" },
  { key: "all", label: "All" },
  { key: "completed", label: "Done" },
  { key: "failed", label: "Failed" },
  { key: "cancelled", label: "Cancelled" },
];

/** Whether a task is still to run or running. */
export function isActive(task: ScheduledTaskInfo): boolean {
  return task.status === "pending" || task.status === "running";
}

/** The tasks a filter and a search show: active first, then the latest due. */
export function visibleTasks(tasks: readonly ScheduledTaskInfo[], filter: TaskFilter, query: string): ScheduledTaskInfo[] {
  const q = query.trim().toLowerCase();
  return tasks
    .filter((t) => (filter === "all" ? true : filter === "active" ? isActive(t) : t.status === filter))
    .filter((t) => !q || t.description.toLowerCase().includes(q) || t.id.toLowerCase().includes(q))
    .sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || (b.scheduled_at ?? "").localeCompare(a.scheduled_at ?? ""));
}

type View = { kind: "none" } | { kind: "task"; id: string } | { kind: "new" } | { kind: "edit"; id: string };

function modeLabel(mode: ScheduledTaskInfo["permission_mode"]): string {
  return mode === "dontAsk" ? "Strict" : mode === "bypassPermissions" ? "Auto" : "Ask";
}

/** igni's scheduled tasks: list, make, change, delete, run now, cancel, and each task's runs. */
export function Schedules({ transport, workflows, refreshEveryMs = 5000, title = "Scheduled tasks", allowedModes, ...look }: SchedulesProps) {
  const [tasks, setTasks] = useState<ScheduledTaskInfo[] | null>(null);
  const [runs, setRuns] = useState<ScheduledRunInfo[] | null>(null);
  const [filter, setFilter] = useState<TaskFilter>("active");
  const [query, setQuery] = useState("");
  const [view, setViewState] = useState<View>({ kind: "none" });
  // Which way the last move went, into a detail or back to the list; it picks the compact entrance.
  const [nav, setNav] = useState<"forward" | "back">("forward");
  // The task on show, so runs that arrive after the view moved on are dropped.
  const shownId = useRef("");
  const setView = (next: View) => {
    shownId.current = next.kind === "task" ? next.id : "";
    setNav(next.kind === "none" ? "back" : "forward");
    setViewState(next);
  };
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");
  const listId = useId();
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

  const readRuns = useCallback(async () => {
    const id = shownId.current;
    if (!id) return;
    try {
      const list = await transport.listRuns(id);
      if (shownId.current === id) setRuns(list);
    } catch (e) {
      if (shownId.current === id) setError(messageOf(e));
    }
  }, [transport]);

  const readTasks = useCallback(async () => {
    try {
      setTasks(await transport.listTasks());
    } catch (e) {
      setError(messageOf(e));
    }
  }, [transport]);

  const refresh = useCallback(async () => {
    await Promise.all([readTasks(), readRuns()]);
  }, [readTasks, readRuns]);

  useEffect(() => {
    void refresh();
    if (!refreshEveryMs) return;
    const timer = setInterval(() => void refresh(), refreshEveryMs);
    return () => clearInterval(timer);
  }, [refresh, refreshEveryMs]);

  const openId = view.kind === "task" ? view.id : "";
  useEffect(() => {
    setConfirmDelete(false);
    setRuns(null);
    void readRuns();
  }, [readRuns, openId]);

  const act = async (work: () => Promise<unknown>) => {
    setError("");
    try {
      await work();
      await refresh();
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const save = async (spec: ScheduledTaskSpec) => {
    const saved =
      view.kind === "edit" && transport.update ? await transport.update(view.id, spec) : await transport.create!(spec);
    await refresh();
    setView({ kind: "task", id: saved.id });
  };

  const list = tasks ?? [];
  const visible = visibleTasks(list, filter, query);
  const open = list.find((t) => t.id === (view.kind === "task" || view.kind === "edit" ? view.id : ""));
  const back = () => setView({ kind: "none" });
  const leave = view.kind === "edit" ? () => setView({ kind: "task", id: view.id }) : back;
  const nested =
    view.kind === "none"
      ? null
      : {
          title: view.kind === "new" ? "New task" : view.kind === "edit" ? "Edit task" : (open?.description ?? title),
          subtitle: view.kind === "edit" ? open?.description : undefined,
          backLabel: view.kind === "edit" ? "Back to the task" : `Back to ${title}`,
          onBack: leave,
        };

  const bare = tasks?.length === 0;
  const listing = bare ? (
    <ScreenState icon={<ScheduleIcon size={28} />} title="Nothing scheduled.">
      What igni is asked to do later, or again and again, is listed here.
    </ScreenState>
  ) : (
    <div className="igni-screen-lists" data-enter={nav}>
      <input
        type="search"
        className="igni-screen-input"
        aria-label="Search tasks"
        placeholder="Search tasks…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {tasks === null && !error && <Skeleton label="Reading tasks" />}
      {list.length > 0 && visible.length === 0 && <EmptyNote>No tasks match.</EmptyNote>}
      <ul className="igni-screen-list" id={listId}>
        {visible.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              className="igni-screen-item"
              aria-current={open?.id === t.id ? "true" : undefined}
              onClick={() => setView({ kind: "task", id: t.id })}
            >
              <span className="igni-screen-item-title">
                <span>{t.workflow ? `${t.description} (workflow)` : t.description}</span> <StatusPill status={t.status} />
              </span>
              <span className="igni-screen-item-sub">
                {t.recurrence ? `${formatRepeat(t.recurrence)} · ` : ""}next {formatWhen(t.scheduled_at)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );

  const detail = () => {
    if (view.kind === "new" || (view.kind === "edit" && open)) {
      return (
        <ScheduleForm
          key={view.kind === "edit" ? view.id : "new"}
          task={view.kind === "edit" ? open : undefined}
          workflows={workflows}
          secretNames={secretNames}
          allowedModes={allowedModes}
          onSave={save}
          onCancel={leave}
        />
      );
    }
    if (view.kind !== "task" || !open) return <ScreenState icon={<ScheduleIcon size={28} />}>Pick a task to see its runs.</ScreenState>;
    const pendingOnly = open.status === "pending";
    return (
      <article className="igni-sched-task" aria-label={`Task ${open.description}`}>
        <header className="igni-wf-run-head">
          <h3 className="igni-wf-run-name">{open.description}</h3>
          <StatusPill status={open.status} />
        </header>
        <dl className="igni-screen-facts">
          <dt>Runs</dt>
          <dd>{open.workflow ? `workflow ${open.workflow}` : "a prompt"}</dd>
          <dt>When</dt>
          <dd>{open.recurrence ? formatRepeat(open.recurrence) : "once"}</dd>
          <dt>Next</dt>
          <dd>{formatWhen(open.scheduled_at)}</dd>
          <dt>Time zone</dt>
          <dd>{open.time_zone || "—"}</dd>
          <dt>Retries</dt>
          <dd>{open.retries ?? 0}</dd>
          <dt>Approvals</dt>
          <dd>{modeLabel(open.permission_mode)}</dd>
        </dl>
        <div className="igni-screen-row">
          {transport.runNow && (
            <Button variant="secondary" size="sm" onClick={() => void act(() => transport.runNow!(open))}>
              Run now
            </Button>
          )}
          {isActive(open) && (
            <Button variant="secondary" size="sm" onClick={() => void act(() => transport.cancel(open.id))}>
              Cancel
            </Button>
          )}
          {pendingOnly && transport.update && (
            <Button variant="secondary" size="sm" onClick={() => setView({ kind: "edit", id: open.id })}>
              Edit
            </Button>
          )}
          {transport.remove &&
            (confirmDelete ? (
              <>
                <span className="igni-screen-note">Delete this task and its occurrences?</span>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() =>
                    void act(async () => {
                      await transport.remove!(open.id);
                      back();
                    })
                  }
                >
                  Delete
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setConfirmDelete(false)}>
                  Keep
                </Button>
              </>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => setConfirmDelete(true)}>
                Delete…
              </Button>
            ))}
        </div>
        {open.error && <ErrorNote>{open.error}</ErrorNote>}
        {open.result && (
          <section className="igni-wf-block" aria-label="Result">
            <PlainMarkdown text={open.result} />
          </section>
        )}
        <h4 className="igni-screen-subtitle">Runs</h4>
        {runs === null && <Skeleton label="Reading runs" rows={2} />}
        {runs?.length === 0 && <EmptyNote>No runs yet.</EmptyNote>}
        <ul className="igni-screen-list igni-sched-runs">
          {runs?.map((r) => (
            <li key={r.run_id} className="igni-sched-run">
              <StatusPill status={r.outcome} />
              <span className="igni-screen-item-sub">{formatWhen(r.fired_at)}</span>
              {r.detail && <span className="igni-screen-item-sub">{r.detail}</span>}
              {r.secrets && (
                <span className="igni-screen-item-sub">
                  {r.secrets.length ? `Secrets: ${r.secrets.join(", ")}` : "No secrets"}
                </span>
              )}
            </li>
          ))}
        </ul>
      </article>
    );
  };

  return (
    <ScreenFrame
      title={title}
      {...look}
      tabs={bare ? undefined : (
        <ScreenTabs
          label="Show"
          controls={listId}
          value={filter}
          onChange={(f) => {
            setFilter(f);
            const shown = view.kind === "task" || view.kind === "edit" ? view.id : "";
            if (shown && !visibleTasks(list, f, "").some((t) => t.id === shown)) setView({ kind: "none" });
          }}
          tabs={FILTERS.map((f) => ({ value: f.key, label: f.label, count: visibleTasks(list, f.key, "").length }))}
        />
      )}
      nested={(compact) => (compact ? nested : null)}
      actions={(compact) =>
        transport.create && !(compact && nested) ? (
          <Button variant="primary" size="sm" onClick={() => setView({ kind: "new" })}>
            New
          </Button>
        ) : undefined
      }
    >
      {(compact) => (
        <>
          {error && <ErrorNote>{error}</ErrorNote>}
          {compact ? (
            view.kind === "none" ? listing : <div className="igni-screen-detail" data-enter="forward">{detail()}</div>
          ) : bare && view.kind === "none" ? (
            listing
          ) : (
            <div className="igni-screen-split">
              {listing}
              <div className="igni-screen-detail">{detail()}</div>
            </div>
          )}
        </>
      )}
    </ScreenFrame>
  );
}
