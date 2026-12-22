/**
 * igni's permission modes, by the names chat-react gives them: Ask, Auto and
 * Strict, with Plan and Accept edits for a host that lists them. A host
 * offers Ask and Strict unless it lists more; igni's policy decides which
 * are allowed, and a program never loosens it. The wording speaks to a
 * person outside igni's organisation: it never names one.
 */

/** A mode by its wire value: `default` (Ask), `bypassPermissions` (Auto), `dontAsk` (Strict), `plan`, `acceptEdits`, and `unchecked`, which is never offered. */
export type PermissionMode = "default" | "plan" | "bypassPermissions" | "dontAsk" | "acceptEdits" | "unchecked";

/** The modes a person may be offered. */
export type PickableMode = "default" | "bypassPermissions" | "dontAsk" | "plan" | "acceptEdits";

/** Where the session's mode stands, as igni says (`get_permission_mode`). */
export interface ModeState {
  /** The mode now, by its wire value. */
  mode: string;
  /** The modes igni's policy lets the session switch to now. */
  allowed: string[];
  /** Who limits them in igni; not shown to the person. */
  locked_by?: "organisation" | "group" | null;
  /** The mode's name as igni's window shows it. */
  label?: string;
  /** The mode the session started in. */
  started_in?: string;
}

/** One mode as the switcher shows it. */
export interface ModeOption {
  /** The mode's wire value. */
  value: PickableMode;
  /** Its name in the switcher. */
  label: string;
  /** What it does, in a line. */
  description: string;
}

/** Every mode a person may be offered, in the order the switcher lists them. */
export const MODE_OPTIONS: readonly ModeOption[] = Object.freeze([
  { value: "default", label: "Ask", description: "Asks before each tool that changes something." },
  { value: "bypassPermissions", label: "Auto", description: "Runs every tool without asking; deny rules still block." },
  { value: "dontAsk", label: "Strict", description: "Runs only what a rule allows; nothing is asked." },
  { value: "plan", label: "Plan", description: "Reads only, and drafts a plan for you to approve first." },
  { value: "acceptEdits", label: "Accept edits", description: "Edits files without asking; other tools still ask." },
]);

/** What a host offers unless it lists more: Ask and Strict. Auto is offered only when a host lists it. */
export const DEFAULT_MODES: readonly PickableMode[] = Object.freeze(["default", "dontAsk"]);

const LABELS: Readonly<Record<string, string>> = {
  default: "Ask",
  bypassPermissions: "Auto",
  dontAsk: "Strict",
  plan: "Plan",
  acceptEdits: "Accept edits",
  unchecked: "Unchecked",
};

/** A mode's name as the switcher shows it; an unknown one as itself. */
export function modeLabel(mode: string): string {
  return LABELS[mode] ?? mode;
}

/** The modes the host offers: its list (never `unchecked`), or Ask and Strict. */
export function offered(allowedModes?: readonly string[]): readonly string[] {
  return allowedModes ?? DEFAULT_MODES;
}

/** What the person may pick: the modes the host offers that igni's policy allows now. */
export function pickable(state: ModeState | null, allowedModes?: readonly string[]): ModeOption[] {
  if (!state) return [];
  const host = offered(allowedModes);
  return MODE_OPTIONS.filter((o) => host.includes(o.value) && state.allowed.includes(o.value));
}

/** The modes the host offers but igni's policy refuses now: shown, not pickable. */
export function lockedOut(state: ModeState | null, allowedModes?: readonly string[]): ModeOption[] {
  if (!state) return [];
  const host = offered(allowedModes);
  return MODE_OPTIONS.filter((o) => host.includes(o.value) && !state.allowed.includes(o.value));
}

/** The words the switcher says when a mode cannot be had; a host replaces them (`<Chat labels>`). */
export interface ModeLabels {
  /** Beside a mode the switcher lists but cannot pick. "Not available here" by default. */
  modeLocked?: string;
  /** Said when a change is refused: a sentence, or one made from igni's reason (which may name igni's organisation). */
  modeRefused?: string | ((mode: string, reason: string) => string);
}

/** The words for a locked mode. */
export function lockedText(labels?: ModeLabels): string {
  return labels?.modeLocked ?? "Not available here";
}

/** The words for a refused change to `mode`; igni's own reason is shown only by a host that asks for it. */
export function refusedText(mode: string, reason: string, labels?: ModeLabels): string {
  const custom = labels?.modeRefused;
  if (typeof custom === "function") return custom(mode, reason);
  return custom ?? `${modeLabel(mode)} is not available here.`;
}
