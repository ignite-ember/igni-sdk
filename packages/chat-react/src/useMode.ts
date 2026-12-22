/**
 * The open thread's permission mode: read when the thread opens, kept up to
 * date (the transport's `onMode`, and the `permission_mode_changed` push in
 * the chat's stream), set to the host's `defaultMode` once per thread when
 * igni allows it, and switched on the person's pick. A host that holds the
 * mode (`mode`) decides it; the chat then only asks igni to follow.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { offered, refusedText, type ModeLabels, type ModeState, type PickableMode } from "./modes.js";
import type { ChatTransport } from "./transport.js";

/** What the mode switcher is given by the chat. */
export interface ModeOptions {
  /** Whether the chat shows the switcher at all; off, the mode is neither read nor set. */
  enabled?: boolean;
  /** Set once when a thread opens, if igni's policy and `allowedModes` allow it. */
  defaultMode?: PickableMode;
  /** The modes the host offers; left out, Ask and Strict. */
  allowedModes?: readonly string[];
  /** The host's words for a refused change. */
  labels?: ModeLabels;
  /** The mode the host holds; the chat asks igni to follow it. */
  mode?: PickableMode;
  /** Told of every mode the person picks (and, uncontrolled, of each change that took). */
  onModeChange?: (mode: PickableMode) => void;
}

/** The mode switcher's state and its one action. */
export interface ModeController {
  /** Where the mode stands, as igni last said; null until read. */
  state: ModeState | null;
  /** Why the last change was refused; "" for none. */
  refusal: string;
  /** A change is on its way. */
  busy: boolean;
  /** The person picked a mode: switched, or handed to a host that holds the mode. */
  pick(mode: PickableMode): void;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whether `mode` may be set now: the host offers it and igni allows it. */
function settable(state: ModeState, mode: string, allowedModes?: readonly string[]): boolean {
  return state.allowed.includes(mode) && offered(allowedModes).includes(mode);
}

/** The open thread's permission mode over `transport`: read, kept current, defaulted once and switched. */
export function useMode(
  transport: ChatTransport,
  thread: string | null,
  changes: number,
  options: ModeOptions,
): ModeController {
  const { enabled = true, defaultMode, allowedModes, labels, mode, onModeChange } = options;
  const [state, setState] = useState<ModeState | null>(null);
  const [refusal, setRefusal] = useState("");
  const [busy, setBusy] = useState(false);
  const defaulted = useRef(new Set<string>());
  // Read when a refusal is said, so a host's inline labels object starts nothing over.
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  // The host's mode igni was last asked to follow: a refused one is not asked again until it changes.
  const followed = useRef<string | undefined>(undefined);

  const apply = useCallback(
    async (next: string): Promise<boolean> => {
      if (!transport.setMode) return false;
      setBusy(true);
      try {
        setState(await transport.setMode(next));
        setRefusal("");
        return true;
      } catch (error) {
        setRefusal(refusedText(next, messageOf(error), labelsRef.current));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [transport],
  );

  // Read when the thread opens, and again when igni says the mode changed.
  useEffect(() => {
    if (!enabled || !transport.getMode) return;
    let live = true;
    transport.getMode().then(
      (read) => live && setState(read),
      () => live && setState(null),
    );
    return () => {
      live = false;
    };
  }, [transport, thread, changes, enabled]);

  useEffect(() => (enabled ? transport.onMode?.((read) => setState(read)) : undefined), [transport, enabled]);

  // The host's default, once per thread, when allowed and the host does not hold the mode.
  useEffect(() => {
    if (!state || !defaultMode || mode !== undefined) return;
    const key = thread ?? "";
    if (defaulted.current.has(key)) return;
    defaulted.current.add(key);
    if (state.mode !== defaultMode && settable(state, defaultMode, allowedModes)) void apply(defaultMode);
  }, [state, defaultMode, mode, thread, allowedModes, apply]);

  // A host that holds the mode: igni follows it, once per value the host sets.
  useEffect(() => {
    if (!state || mode === undefined || state.mode === mode || followed.current === mode) return;
    followed.current = mode;
    if (!settable(state, mode, allowedModes)) {
      setRefusal(refusedText(mode, "", labelsRef.current));
      return;
    }
    void apply(mode);
  }, [state, mode, allowedModes, apply]);

  const pick = useCallback(
    (next: PickableMode) => {
      if (mode !== undefined) {
        onModeChange?.(next);
        return;
      }
      void apply(next).then((took) => took && onModeChange?.(next));
    },
    [mode, onModeChange, apply],
  );

  return { state, refusal, busy, pick };
}
