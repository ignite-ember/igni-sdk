/** Every word the terminal shows, for a host to replace. */

/** The terminal's text. Each left out keeps igni's. */
export interface TerminalLabels {
  /** The screen's heading and its accessible name. */
  title: string;
  /** The row of tabs' accessible name. */
  terminals: string;
  /** A tab whose shell igni did not name yet. */
  shell: string;
  /** The button that opens another shell. */
  newTerminal: string;
  /** A tab's × , given the tab's name. */
  close: (name: string) => string;
  /** Beside the name of a tab whose shell ended. */
  exited: string;
  /** No shell is open. */
  empty: string;
  /** igni opens no terminal here. */
  notAvailable: string;
  /** Under it: who can change that. */
  notAvailableHint: string;
  /** While a shell opens. */
  opening: string;
  /** While the way to igni is broken. */
  reconnecting: string;
  /** Under a shell that ended. */
  restartHint: string;
  /** The button that replaces a shell that ended. */
  newShell: string;
  /** The button after a failure. */
  tryAgain: string;
  /** The terminal's own code could not be loaded. */
  loadFailed: string;
  /** How the keyboard leaves the terminal. */
  leaveHint: string;
  /** Written into the screen when a shell ends. */
  exitedLine: (exitCode: number | null) => string;
  /** Written into the screen when igni lost the shell and a new one took its place. */
  replacedLine: string;
  /** The row of keys a touch keyboard lacks. */
  keys: string;
  /** Its key held for the next letter typed. */
  ctrl: string;
  /** Its paste button. */
  paste: string;
  /** Its arrow key up. */
  up: string;
  /** Its arrow key down. */
  down: string;
  /** Its arrow key left. */
  left: string;
  /** Its arrow key right. */
  right: string;
}

/** The terminal's text as igni words it. */
export const TERMINAL_LABELS: Readonly<TerminalLabels> = Object.freeze({
  title: "Terminal",
  terminals: "Terminals",
  shell: "Terminal",
  newTerminal: "New terminal",
  close: (name: string) => `Close ${name}`,
  exited: "exited",
  empty: "No terminal is open.",
  notAvailable: "Not available here",
  notAvailableHint: "Ask whoever manages this app to turn on the terminal.",
  opening: "Opening the terminal…",
  reconnecting: "Reconnecting…",
  restartHint: "Press Enter to start a new shell.",
  newShell: "New shell",
  tryAgain: "Try again",
  loadFailed: "The terminal could not be loaded.",
  leaveHint: "Press Escape, then Tab, to leave the terminal.",
  exitedLine: (exitCode: number | null) =>
    exitCode === null ? "[process exited]" : `[process exited with code ${exitCode}]`,
  replacedLine: "[reconnected — new shell]",
  keys: "Terminal keys",
  ctrl: "Ctrl",
  paste: "Paste",
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
});
