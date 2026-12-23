/**
 * What the terminal and files screens hear from igni besides their own calls:
 * whether each is open here, that it changed, and that the way to igni broke
 * or came back. igni decides whether they are open (in a cloud VM, by the VM's
 * profile) and refuses the calls itself; the screens only show it.
 */

import type { Unsubscribe } from "../transport.js";

/** What is open to the person (`get_workspace_access`). */
export interface WorkspaceAccess {
  /** Whether a terminal may be opened. */
  terminal: boolean;
  /** Whether the project's files may be browsed and opened. */
  files: boolean;
}

/** Any event the host's backend passes on; the screens pick out the ones they know. */
export interface WorkspaceEvent {
  /** igni's `push_notification`, or the relay's `workspace_connection` and `workspace_entered`. */
  type?: string;
}

/** The part of a screen's transport that both screens share. */
export interface WorkspaceTransport {
  /** What is open here (`get_workspace_access`). Optional: left out, the screen is shown and igni's refusals are too. */
  access?(): Promise<WorkspaceAccess>;
  /** Every event the backend passes on, as it arrives: the chat's own `subscribe` will do. */
  subscribe?(onEvent: (event: WorkspaceEvent) => void): Unsubscribe;
}

/** An event read at the boundary: the push's channel and payload, the state of the way to igni, or that the chat is in another thread. */
export type WorkspaceSignal =
  | { kind: "push"; channel: string; payload: Record<string, unknown> }
  | { kind: "connection"; connected: boolean }
  | { kind: "entered" };

/** What `event` says to a workspace screen; `null` for any other event. */
export function readWorkspaceEvent(event: WorkspaceEvent): WorkspaceSignal | null {
  const e = event as { type?: unknown; channel?: unknown; payload?: unknown; connected?: unknown } | null;
  if (e?.type === "workspace_connection") return { kind: "connection", connected: e.connected === true };
  if (e?.type === "workspace_entered") return { kind: "entered" };
  if (e?.type !== "push_notification" || typeof e.channel !== "string") return null;
  const payload = e.payload && typeof e.payload === "object" ? (e.payload as Record<string, unknown>) : {};
  return { kind: "push", channel: e.channel, payload };
}
