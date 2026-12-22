/**
 * How a chat reaches igni: through the host app's own backend, never by a
 * direct browser connection. The host owns sign-in and sessions; its backend
 * talks to igni with `@ignite-ember/igni-client` (see its `relay`) and passes
 * the events to the page over its own SSE or WebSocket.
 *
 * A host implements this interface over that channel. Every command resolves
 * once the backend has taken it; what igni does about it comes back as events.
 */

import type { ApprovalDecision, ChatEvent, HistoryTurn, Thread } from "./events.js";
import type { Attachment } from "./model.js";

/** Stop listening. */
export type Unsubscribe = () => void;

/** How the page reaches the host's backend: igni's events in, commands out (README, "The transport"). */
export interface ChatTransport {
  /** Every igni event of the open thread, as it arrives. */
  subscribe(onEvent: (event: ChatEvent) => void): Unsubscribe;
  /** Send a prompt to the open thread, with the files `upload` stored. */
  send(text: string, attachments: Attachment[]): Promise<void>;
  /** Answer a paused run's tool calls, every one of them. */
  approve(runId: string, decisions: ApprovalDecision[]): Promise<void>;
  /** Stop the run that is going (a paused one is refused by its approvals). */
  cancel(): Promise<void>;
  /** Send `text` again, superseding the run that was cut off. */
  retry(text: string): Promise<void>;
  /** Store a file in the open thread; mention its `path` in a prompt. */
  upload(file: File): Promise<Attachment>;
  /** The threads the person may open, newest first. Optional: a chat without a
   *  thread list leaves it out. */
  listThreads?(): Promise<Thread[]>;
  /** Make `threadId` the open thread, and answer its past turns. */
  openThread?(threadId: string): Promise<HistoryTurn[]>;
  /** Approve or refine a submitted plan. Optional. */
  decidePlan?(runId: string, decision: "approve" | "dismiss"): Promise<void>;
}
