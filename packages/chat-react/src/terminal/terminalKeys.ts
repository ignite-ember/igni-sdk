/**
 * The keys the terminal does not leave to the shell: another tab, copy and
 * paste where Ctrl is the clipboard's key, and the way out for the keyboard.
 */

/** How long after Escape a Tab still leaves the terminal. */
export const LEAVE_MS = 1500;

/** What a key does instead of reaching the shell. */
export type TerminalKey = "new-tab" | "copy" | "paste" | "leave";

/** Whether the clipboard's key is ⌘ here, so that Ctrl is always the shell's. */
export function isApple(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform);
}

/** Reads the terminal's keydowns one after another. */
export class TerminalKeys {
  private escapedAt = -Infinity;

  constructor(private readonly apple = isApple()) {}

  /** What `e` does, or `null` for a key that is the shell's. `selected`: whether text is selected. */
  read(e: KeyboardEvent, selected: boolean): TerminalKey | null {
    const escaped = e.timeStamp - this.escapedAt < LEAVE_MS;
    // Shift on its own keeps the way open, so that Shift+Tab goes back.
    if (e.key !== "Shift") this.escapedAt = e.key === "Escape" ? e.timeStamp : -Infinity;
    if (e.key === "Tab" && escaped) return "leave";
    if (!e.ctrlKey || e.metaKey || e.altKey) return null;
    if (e.shiftKey && e.code === "Backquote") return "new-tab";
    if (this.apple) return null;
    if (e.code === "KeyC" && (e.shiftKey || selected)) return "copy";
    if (e.code === "KeyV") return "paste";
    return null;
  }
}
