"use client";
/**
 * Make or change a scheduled task: a prompt or a workflow, when it runs (in
 * words igni reads, or a cron expression) and in which time zone, how many
 * retries, and Ask or Strict. Auto is never offered: it is the person's to
 * set, in igni's own window.
 */

import { useId, useState, type FormEvent } from "react";

import { Button } from "../page/Button.js";
import { Collapse } from "../screens/parts.js";
import { browserZone, TimeZonePicker } from "../screens/TimeZonePicker.js";
import { readArgs } from "../workflows/StartWorkflowForm.js";
import { SecretsPicker } from "../screens/SecretsPicker.js";
import type { ScheduledTaskInfo, ScheduledTaskSpec } from "./transport.js";

/** A schedule form's props: the task to change (none to make one), the workflows to pick from, and what saving does. */
export interface ScheduleFormProps {
  /** The task being changed; left out, the form makes a new one. */
  task?: ScheduledTaskInfo;
  /** Workflow names to choose from; left out, a name is typed. */
  workflows?: readonly string[];
  /** Save the task; a rejection is shown under the form. */
  onSave: (spec: ScheduledTaskSpec) => Promise<void> | void;
  /** Leave the form without saving. */
  onCancel: () => void;
  /** The secret names the VM holds; left out, there is no secrets choice and saving leaves the task's as they are. */
  secretNames?: readonly string[];
  /** The approvals modes the host offers a task: Ask (`default`) and Strict (`dontAsk`) by default. Auto is never offered to a program. */
  allowedModes?: readonly string[];
}

/** The approvals modes a program may give a task; never Auto. */
const TASK_MODES: ReadonlyArray<{ value: "default" | "dontAsk"; label: string }> = [
  { value: "default", label: "Ask" },
  { value: "dontAsk", label: "Strict" },
];

/** What the form holds, as text. */
export interface ScheduleDraft {
  /** Whether the task runs a prompt or a workflow. */
  kind: "prompt" | "workflow";
  /** The prompt, or the name a workflow task is listed under. */
  description: string;
  /** The workflow it starts. */
  workflow: string;
  /** The workflow's input, as JSON text. */
  args: string;
  /** Whether `when` or `cron` says when it runs. */
  timing: "when" | "cron";
  /** When it runs, in words igni reads. */
  when: string;
  /** When it runs, as a five-field cron expression. */
  cron: string;
  /** The IANA zone its times are read in. */
  timeZone: string;
  /** How many retries, as typed. */
  retries: string;
  /** Ask (`default`) or Strict (`dontAsk`). */
  mode: "default" | "dontAsk";
  /** The only secrets its runs get; null: every secret the VM holds. */
  secrets?: string[] | null;
}

/** A draft from a task to change, or an empty one. */
export function draftOf(task?: ScheduledTaskInfo): ScheduleDraft {
  const recurrence = task?.recurrence ?? "";
  const cron = recurrence.startsWith("cron ") ? recurrence.slice(5) : "";
  return {
    kind: task?.workflow ? "workflow" : "prompt",
    description: task?.description ?? "",
    workflow: task?.workflow ?? "",
    args: task?.workflow ? JSON.stringify(task.workflow_args ?? {}, null, 2) : "{}",
    timing: cron ? "cron" : "when",
    when: cron ? "" : recurrence,
    cron,
    timeZone: task?.time_zone || browserZone(),
    retries: String(task?.retries ?? 0),
    mode: task?.permission_mode === "dontAsk" ? "dontAsk" : "default",
    secrets: task?.secrets ?? null,
  };
}

/** The spec a draft asks for, or why it cannot be saved. */
export function specOf(draft: ScheduleDraft): { spec: ScheduledTaskSpec } | { error: string } {
  const description = draft.description.trim();
  if (!description) {
    return { error: draft.kind === "workflow" ? "Give the task a name." : "Say what the task should do." };
  }
  const retries = Number(draft.retries);
  if (!Number.isInteger(retries) || retries < 0 || retries > 5) return { error: "Retries is a whole number from 0 to 5." };
  const spec: ScheduledTaskSpec = {
    description,
    time_zone: draft.timeZone.trim(),
    retries,
    permission_mode: draft.mode,
  };
  if (draft.timing === "cron") {
    const cron = draft.cron.trim().split(/\s+/).filter(Boolean);
    if (cron.length !== 5) return { error: "A cron expression has five fields: minute hour day month weekday." };
    spec.cron = cron.join(" ");
  } else {
    const when = draft.when.trim();
    if (!when) return { error: "Say when it runs, like “daily at 9am” or “every 2 hours”." };
    spec.when = when;
  }
  if (draft.kind === "workflow") {
    const workflow = draft.workflow.trim();
    if (!workflow) return { error: "Pick the workflow it starts." };
    const read = readArgs(draft.args);
    if ("error" in read) return { error: read.error };
    spec.workflow = workflow;
    spec.workflow_args = read.args;
  }
  return { spec };
}

/** The form that makes or changes a scheduled task. */
export function ScheduleForm({ task, workflows, onSave, onCancel, secretNames, allowedModes }: ScheduleFormProps) {
  const modes = TASK_MODES.filter((m) => !allowedModes || allowedModes.includes(m.value));
  // A new task starts on the first mode the host offers.
  const [draft, setDraft] = useState<ScheduleDraft>(() => {
    const first = draftOf(task);
    return !task && modes[0] && !modes.some((m) => m.value === first.mode) ? { ...first, mode: modes[0].value } : first;
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  const set = <K extends keyof ScheduleDraft>(key: K, value: ScheduleDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const read = specOf(draft);
    if ("error" in read) {
      setError(read.error);
      return;
    }
    setError("");
    setBusy(true);
    try {
      await onSave(secretNames ? { ...read.spec, secrets: draft.secrets ?? null } : read.spec);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="igni-sched-form" onSubmit={submit} aria-label={task ? "Change the task" : "New scheduled task"}>
      <h3 className="igni-wf-run-name">{task ? "Change the task" : "New scheduled task"}</h3>
      <fieldset className="igni-screen-choice">
        <legend className="igni-screen-label">It runs</legend>
        <label>
          <input type="radio" name={`${id}-kind`} checked={draft.kind === "prompt"} onChange={() => set("kind", "prompt")} /> A prompt
        </label>
        <label>
          <input type="radio" name={`${id}-kind`} checked={draft.kind === "workflow"} onChange={() => set("kind", "workflow")} /> A workflow
        </label>
      </fieldset>
      <label className="igni-screen-label" htmlFor={`${id}-desc`}>
        {draft.kind === "workflow" ? "Name it is listed under" : "What to do"}
      </label>
      {draft.kind === "workflow" ? (
        <input id={`${id}-desc`} className="igni-screen-input" value={draft.description} onChange={(e) => set("description", e.target.value)} />
      ) : (
        <textarea id={`${id}-desc`} className="igni-screen-input" rows={3} value={draft.description} onChange={(e) => set("description", e.target.value)} />
      )}
      <Collapse open={draft.kind === "workflow"}>
        <div className="igni-screen-stack">
          <label className="igni-screen-label" htmlFor={`${id}-wf`}>
            Workflow
          </label>
          {workflows && workflows.length > 0 ? (
            <select id={`${id}-wf`} className="igni-screen-input" value={draft.workflow} onChange={(e) => set("workflow", e.target.value)}>
              <option value="">Choose…</option>
              {workflows.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          ) : (
            <input id={`${id}-wf`} className="igni-screen-input" value={draft.workflow} onChange={(e) => set("workflow", e.target.value)} />
          )}
          <label className="igni-screen-label" htmlFor={`${id}-args`}>
            Input (a JSON object)
          </label>
          <textarea id={`${id}-args`} className="igni-screen-input igni-screen-code" rows={3} spellCheck={false} value={draft.args} onChange={(e) => set("args", e.target.value)} />
        </div>
      </Collapse>
      <fieldset className="igni-screen-choice">
        <legend className="igni-screen-label">When</legend>
        <label>
          <input type="radio" name={`${id}-timing`} checked={draft.timing === "when"} onChange={() => set("timing", "when")} /> In words
        </label>
        <label>
          <input type="radio" name={`${id}-timing`} checked={draft.timing === "cron"} onChange={() => set("timing", "cron")} /> Cron
        </label>
      </fieldset>
      {draft.timing === "when" ? (
        <input
          aria-label="When it runs"
          className="igni-screen-input"
          placeholder="daily at 9am, every 2 hours, in 30 minutes…"
          value={draft.when}
          onChange={(e) => set("when", e.target.value)}
        />
      ) : (
        <input
          aria-label="Cron expression"
          className="igni-screen-input igni-screen-code"
          placeholder="0 9 * * 1-5"
          value={draft.cron}
          onChange={(e) => set("cron", e.target.value)}
        />
      )}
      <div className="igni-screen-field">
        <span id={`${id}-tz`} className="igni-screen-label">
          Time zone
        </span>
        <TimeZonePicker value={draft.timeZone} onChange={(zone) => set("timeZone", zone)} labelledBy={`${id}-tz`} />
      </div>
      <div className="igni-screen-fields">
        <label className="igni-screen-field">
          <span className="igni-screen-label">Retries</span>
          <input className="igni-screen-input" type="number" min={0} max={5} value={draft.retries} onChange={(e) => set("retries", e.target.value)} />
        </label>
        <label className="igni-screen-field">
          <span className="igni-screen-label">Approvals</span>
          <select className="igni-screen-input" value={draft.mode} onChange={(e) => set("mode", e.target.value as ScheduleDraft["mode"])}>
            {modes.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
            {!modes.some((m) => m.value === draft.mode) && (
              <option value={draft.mode} disabled>
                {draft.mode === "dontAsk" ? "Strict" : "Ask"} (not offered)
              </option>
            )}
          </select>
        </label>
      </div>
      {secretNames && (
        <SecretsPicker names={secretNames} value={draft.secrets ?? null} onChange={(secrets) => setDraft((d) => ({ ...d, secrets }))} />
      )}
      {error && (
        <p className="igni-screen-error" role="alert">
          {error}
        </p>
      )}
      <div className="igni-screen-row">
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          {busy ? "Saving…" : task ? "Save" : "Schedule"}
        </Button>
      </div>
    </form>
  );
}
