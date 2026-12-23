/**
 * How the terminal reaches igni: through the host's own backend, which calls
 * igni's terminal RPCs (with `@ignite-ember/igni-client`'s relay) for the
 * session the chat is in. Each method names the relay command it stands for.
 * Reject with igni's `code` on the error (`error.code`): the terminal tells a
 * shell that is gone from one it could not reach by it.
 */

import type { WorkspaceEvent, WorkspaceTransport } from "../screens/workspace.js";
import type { Unsubscribe } from "../transport.js";

/** One running shell of the chat. */
export interface TerminalInfo {
  /** igni's id for it (`terminal_id`). */
  id: string;
  /** The shell it runs, e.g. `/bin/bash`. */
  shell: string;
  /** The folder it started in. */
  cwd: string;
}

/** A shell reattached to, with what it printed most recently. */
export interface AttachedTerminal extends TerminalInfo {
  /** Its recent output, drawn before what it prints next. */
  scrollback: string;
}

/** The terminal's way to igni, through the host's backend. */
export interface TerminalTransport extends WorkspaceTransport {
  /** Open a shell of this size (`terminal_open`). */
  open(cols: number, rows: number): Promise<TerminalInfo>;
  /** The chat's running shells (`terminal_list`). */
  list(): Promise<TerminalInfo[]>;
  /** Watch a running shell again (`terminal_attach`). */
  attach(id: string): Promise<AttachedTerminal>;
  /** Type into a shell (`terminal_input`). The terminal sends one at a time per shell, so keys arrive in order. */
  input(id: string, data: string): Promise<void>;
  /** Tell a shell its size (`terminal_resize`). */
  resize(id: string, cols: number, rows: number): Promise<void>;
  /** End a shell (`terminal_close`). */
  close(id: string): Promise<void>;
  /** Every event the backend passes on: the shells' output comes this way. The chat's own `subscribe` will do. */
  subscribe(onEvent: (event: WorkspaceEvent) => void): Unsubscribe;
}
