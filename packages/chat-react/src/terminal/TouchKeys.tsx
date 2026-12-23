"use client";
/** The keys a phone's keyboard lacks and a shell needs, in a row under the terminal on a touch screen. */

import { useEffect, useState, type PointerEvent } from "react";

import type { TerminalLabels } from "./labels.js";
import type { TerminalManager } from "./terminalManager.js";

const COARSE = "(pointer: coarse)";

/** Whether the person points with a finger. */
function useTouch(): boolean {
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.(COARSE);
    if (!media) return;
    const read = () => setTouch(media.matches);
    read();
    media.addEventListener?.("change", read);
    return () => media.removeEventListener?.("change", read);
  }, []);
  return touch;
}

/** The row's props. */
export interface TouchKeysProps {
  /** The terminals whose shown one gets the keys. */
  manager: TerminalManager;
  /** Whether Ctrl is held for the next key. */
  ctrl: boolean;
  /** Every word shown. */
  labels: TerminalLabels;
}

/** Esc, Tab, Ctrl for the next key, Ctrl+C, the arrows and Paste. */
export function TouchKeys({ manager, ctrl, labels }: TouchKeysProps) {
  if (!useTouch()) return null;
  // The terminal keeps the focus, so the phone's keyboard stays up.
  const hold = (e: PointerEvent) => e.preventDefault();
  const key = (text: string, press: string, name?: string) => (
    <button key={press} type="button" className="igni-terminal-key" aria-label={name} onPointerDown={hold} onClick={() => manager.press(press)}>
      {text}
    </button>
  );
  const paste = () => {
    // A person who says no to the browser's question pastes nothing.
    void navigator.clipboard.readText().then(
      (text) => manager.paste(text),
      () => undefined,
    );
  };
  return (
    <div className="igni-terminal-keys" role="toolbar" aria-label={labels.keys}>
      {key("Esc", "\x1b")}
      {key("Tab", "\t")}
      <button type="button" className="igni-terminal-key" aria-pressed={ctrl} onPointerDown={hold} onClick={() => manager.holdCtrl(!ctrl)}>
        {labels.ctrl}
      </button>
      {key("Ctrl C", "\x03")}
      {key("←", "left", labels.left)}
      {key("↑", "up", labels.up)}
      {key("↓", "down", labels.down)}
      {key("→", "right", labels.right)}
      {typeof navigator.clipboard?.readText === "function" && (
        <button type="button" className="igni-terminal-key" onPointerDown={hold} onClick={paste}>
          {labels.paste}
        </button>
      )}
    </div>
  );
}
