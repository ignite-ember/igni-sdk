"use client";
/**
 * Start one workflow: what it does and its steps, and its input. igni's
 * workflows declare no input schema (a script reads `args` as it defines),
 * so the input is a JSON object, checked before it is sent.
 */

import { useId, useState, type FormEvent } from "react";

import { Button } from "../page/Button.js";
import { SecretsPicker } from "../screens/SecretsPicker.js";
import type { WorkflowInfo } from "./transport.js";

/** A start form's props: the workflow, and what starting it does. */
export interface StartWorkflowFormProps {
  /** The workflow to start, as `list_workflows` lists it. */
  workflow: WorkflowInfo;
  /** Start it with this input (and, with a secrets choice, the secrets it gets); a rejection is shown under the form. */
  onStart: (args: Record<string, unknown>, secrets?: string[] | null) => Promise<void> | void;
  /** The secret names the VM holds; left out, there is no secrets choice and the workflow's own default applies. */
  secretNames?: readonly string[];
  /** Leave the form; left out, there is no Back. */
  onBack?: () => void;
}

/** The input as an object, or why it is not one. */
export function readArgs(text: string): { args: Record<string, unknown> } | { error: string } {
  const trimmed = text.trim();
  if (trimmed === "") return { args: {} };
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return { error: "The input is not valid JSON." };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { error: "The input must be a JSON object, like {\"topic\": \"…\"}." };
  }
  return { args: value as Record<string, unknown> };
}

/** The form that starts a workflow. */
export function StartWorkflowForm({ workflow, onStart, onBack, secretNames }: StartWorkflowFormProps) {
  const [text, setText] = useState("{}");
  const [secrets, setSecrets] = useState<string[] | null>(workflow.secrets ?? null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const errorId = useId();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const read = readArgs(text);
    if ("error" in read) {
      setError(read.error);
      return;
    }
    setError("");
    setBusy(true);
    try {
      if (secretNames) await onStart(read.args, secrets);
      else await onStart(read.args);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const steps = workflow.phases ?? [];
  return (
    <form className="igni-wf-start" onSubmit={submit} aria-label={`Start ${workflow.name}`}>
      <h3 className="igni-wf-run-name">{workflow.name}</h3>
      {workflow.description && <p className="igni-wf-desc">{workflow.description}</p>}
      {workflow.whenToUse && <p className="igni-screen-note">{workflow.whenToUse}</p>}
      {steps.length > 0 && (
        <ol className="igni-wf-steps">
          {steps.map((s, i) => (
            <li key={`${s.title ?? i}-${i}`}>
              <span className="igni-wf-step-title">{s.title ?? `Step ${i + 1}`}</span>
              {s.detail && <span className="igni-screen-note"> — {s.detail}</span>}
            </li>
          ))}
        </ol>
      )}
      <label className="igni-screen-label" htmlFor={inputId}>
        Input (a JSON object)
      </label>
      <textarea
        id={inputId}
        className="igni-screen-input igni-screen-code"
        rows={5}
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      {secretNames && <SecretsPicker names={secretNames} value={secrets} onChange={setSecrets} />}
      {error && (
        <p id={errorId} className="igni-screen-error" role="alert">
          {error}
        </p>
      )}
      <div className="igni-screen-row">
        {onBack && (
          <Button type="button" variant="secondary" size="sm" onClick={onBack}>
            Back
          </Button>
        )}
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          {busy ? "Starting…" : "Start"}
        </Button>
      </div>
    </form>
  );
}
