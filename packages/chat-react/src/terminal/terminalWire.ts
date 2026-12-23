/**
 * The terminal's two push channels, read at the boundary: `terminal_output`
 * (a shell's text) and `terminal_exited` (its end).
 */

import { readWorkspaceEvent, type WorkspaceEvent } from "../screens/workspace.js";

/** Text a shell printed. */
export interface TerminalOutput {
  channel: "terminal_output";
  id: string;
  data: string;
}

/** A shell that ended; `exitCode` is `null` when igni could not tell. */
export interface TerminalExited {
  channel: "terminal_exited";
  id: string;
  exitCode: number | null;
}

/** What igni pushes about one shell. */
export type TerminalEvent = TerminalOutput | TerminalExited;

/** The terminal event `event` carries, or `null` for any other and for one that names no terminal. */
export function readTerminalEvent(event: WorkspaceEvent): TerminalEvent | null {
  const signal = readWorkspaceEvent(event);
  if (signal?.kind !== "push") return null;
  const { terminal_id: id, data, exit_code: exitCode } = signal.payload;
  if (typeof id !== "string" || !id) return null;
  if (signal.channel === "terminal_output") {
    return { channel: signal.channel, id, data: typeof data === "string" ? data : "" };
  }
  if (signal.channel === "terminal_exited") {
    return { channel: signal.channel, id, exitCode: typeof exitCode === "number" ? exitCode : null };
  }
  return null;
}
