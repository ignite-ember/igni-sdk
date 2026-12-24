"use client";
/**
 * Which of the VM's secrets a run's shell commands may see: all of them (the
 * default, nothing sent), only the ones ticked, or none. igni sends names,
 * never values.
 */

import { useId, useState } from "react";

/** A secrets choice's props: the names the VM holds, the choice, and what changing it does. */
export interface SecretsPickerProps {
  /** The names `list_secret_names` answered. */
  names: readonly string[];
  /** `null`: every secret the VM holds; a list: only those (empty: none). */
  value: readonly string[] | null;
  /** Called with the new choice: `null` for all, the sorted names ticked, or `[]` for none. */
  onChange: (value: string[] | null) => void;
}

/** The choice as the form shows it. */
export function secretsModeOf(value: readonly string[] | null): "all" | "some" | "none" {
  if (value === null) return "all";
  return value.length ? "some" : "none";
}

/** The "Secrets this run may use" choice. */
export function SecretsPicker({ names, value, onChange }: SecretsPickerProps) {
  const id = useId();
  // "Only these" with nothing ticked yet sends none; it stays open for the names to be ticked.
  const [picking, setPicking] = useState(false);
  const chosenMode = secretsModeOf(value);
  const mode = chosenMode === "none" && picking ? "some" : chosenMode;
  const chosen = new Set(value ?? []);
  // A name the task keeps that the VM no longer holds is still shown, so it can be taken off.
  const shown = [...new Set([...names, ...chosen])].sort();

  // With nothing to choose from, the choices would say nothing.
  if (shown.length === 0) {
    return (
      <div className="igni-screen-field igni-secrets">
        <span className="igni-screen-label">Secrets this run may use</span>
        <p className="igni-screen-note">This VM holds no secrets.</p>
      </div>
    );
  }

  const toggle = (name: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(name);
    else next.delete(name);
    onChange([...next].sort());
  };

  return (
    <div className="igni-screen-field igni-secrets">
      <fieldset className="igni-screen-choice" aria-describedby={`${id}-note`}>
        <legend className="igni-screen-label">Secrets this run may use</legend>
        <label>
          <input
            type="radio"
            name={`${id}-mode`}
            checked={mode === "all"}
            onChange={() => {
              setPicking(false);
              onChange(null);
            }}
          />{" "}
          All the VM's secrets
        </label>
        <label>
          <input
            type="radio"
            name={`${id}-mode`}
            checked={mode === "some"}
            onChange={() => {
              setPicking(true);
              onChange([]);
            }}
          />{" "}
          Only these
        </label>
        <label>
          <input
            type="radio"
            name={`${id}-mode`}
            checked={mode === "none"}
            onChange={() => {
              setPicking(false);
              onChange([]);
            }}
          />{" "}
          None
        </label>
      </fieldset>
      {mode === "some" && (
        <fieldset className="igni-screen-choice igni-secrets-list">
          <legend className="igni-screen-label">The secrets it gets</legend>
          {shown.map((name) => (
            <label key={name}>
              <input type="checkbox" checked={chosen.has(name)} onChange={(e) => toggle(name, e.target.checked)} />{" "}
              <span className="igni-screen-code">{name}</span>
              {!names.includes(name) && <span className="igni-screen-note">(not on this VM)</span>}
            </label>
          ))}
        </fieldset>
      )}
      <p id={`${id}-note`} className="igni-screen-note">
        Only the run's shell commands see them; values are never shown here.
      </p>
    </div>
  );
}
