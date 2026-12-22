"use client";
/**
 * The arguments of an editable tool call as a form: each one in a field
 * typed by its value (text, number, true/false, JSON for lists and objects),
 * for allowing the call once with the person's changes.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import type { JsonValue } from "../events.js";
import { Button } from "../page/Button.js";

/** What the edit form is given: the call's arguments, and what to do with the changes. */
export interface ApprovalEditProps {
  /** The call's arguments as the model asked for them; each becomes a field. */
  args: Record<string, JsonValue>;
  /** Allow the call once with these arguments. */
  onAllow: (edited: Record<string, JsonValue>) => void;
  /** Leave the form; nothing is sent. */
  onCancel: () => void;
}

type Kind = "text" | "long" | "number" | "boolean" | "json";

/** How a value is edited: by its type, a string past 80 characters or with a line break as long text. */
export function kindOf(value: JsonValue): Kind {
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return "number";
  if (typeof value === "string") return value.length > 80 || value.includes("\n") ? "long" : "text";
  return "json";
}

/** A value as its field shows it. */
function draftOf(value: JsonValue): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value, null, 2);
}

/** A field's text as the value it stands for, or the sentence saying why it is not one. */
export function parseDraft(kind: Kind, draft: string): { value: JsonValue } | { error: string } {
  if (kind === "text" || kind === "long") return { value: draft };
  if (kind === "boolean") return { value: draft === "true" };
  if (kind === "number") {
    const n = Number(draft);
    return draft.trim() !== "" && Number.isFinite(n) ? { value: n } : { error: "Enter a number." };
  }
  try {
    return { value: JSON.parse(draft) as JsonValue };
  } catch {
    return { error: "Enter valid JSON." };
  }
}

/** The default form for changing a waiting call's arguments. */
export function ApprovalEdit({ args, onAllow, onCancel }: ApprovalEditProps) {
  const base = useId();
  const entries = Object.entries(args);
  const kinds = Object.fromEntries(entries.map(([k, v]) => [k, kindOf(v)])) as Record<string, Kind>;
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(entries.map(([k, v]) => [k, draftOf(v)])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const first = useRef<HTMLDivElement>(null);

  useEffect(() => {
    first.current?.querySelector<HTMLElement>("input, textarea")?.focus();
  }, []);

  const submit = () => {
    const edited: Record<string, JsonValue> = {};
    const found: Record<string, string> = {};
    for (const [key] of entries) {
      const parsed = parseDraft(kinds[key]!, drafts[key] ?? "");
      if ("error" in parsed) found[key] = parsed.error;
      else edited[key] = parsed.value;
    }
    setErrors(found);
    if (Object.keys(found).length) return;
    onAllow(edited);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
    // The form closes; the panel around the chat stays open.
    e.preventDefault();
    e.stopPropagation();
    onCancel();
  };

  return (
    <div className="approval-edit" role="group" aria-label="Change the arguments" onKeyDown={onKeyDown} ref={first}>
      {entries.map(([key]) => {
        const id = `${base}-${key}`;
        const kind = kinds[key]!;
        const error = errors[key];
        const set = (value: string) => setDrafts((d) => ({ ...d, [key]: value }));
        const described = error ? { "aria-invalid": true, "aria-describedby": `${id}-error` } : {};
        return (
          <div className="approval-edit-field" key={key}>
            {kind === "boolean" ? (
              <label className="approval-edit-check" htmlFor={id}>
                <input
                  id={id}
                  type="checkbox"
                  checked={drafts[key] === "true"}
                  onChange={(e) => set(String(e.target.checked))}
                />
                <span className="approval-edit-label">{key}</span>
              </label>
            ) : (
              <>
                <label className="approval-edit-label" htmlFor={id}>
                  {key}
                </label>
                {kind === "text" || kind === "number" ? (
                  <input
                    id={id}
                    className="approval-edit-input"
                    type="text"
                    inputMode={kind === "number" ? "decimal" : undefined}
                    value={drafts[key] ?? ""}
                    onChange={(e) => set(e.target.value)}
                    {...described}
                  />
                ) : (
                  <textarea
                    id={id}
                    className={`approval-edit-input${kind === "json" ? " approval-edit-json" : ""}`}
                    rows={Math.min(10, Math.max(3, (drafts[key] ?? "").split("\n").length))}
                    value={drafts[key] ?? ""}
                    onChange={(e) => set(e.target.value)}
                    spellCheck={kind === "long"}
                    {...described}
                  />
                )}
              </>
            )}
            {error && (
              <div className="approval-edit-error" id={`${id}-error`}>
                {error}
              </div>
            )}
          </div>
        );
      })}
      <div className="dialog-actions approval-card-actions approval-edit-actions">
        <Button variant="primary" onClick={submit}>
          Allow with changes
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

/** The arguments a change altered, by name: what the model asked, and what ran. */
export function changedKeys(before: Record<string, JsonValue> | null, after: Record<string, JsonValue> | null): string[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...keys].filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]));
}
