"use client";
/**
 * The threads the person may open, newest first, as the host's backend listed
 * them. Presentational: the chat opens the one picked (`useChat().openThread`).
 */

import type { Thread } from "./events.js";

/** What the thread list draws and what a click opens. */
export interface ThreadListProps {
  /** The threads to list, as the transport returned them. */
  threads: readonly Thread[];
  /** The open thread's id, marked in the list; `null` for a new one. */
  current: string | null;
  /** Opens the thread clicked. */
  onOpen: (threadId: string) => void;
  /** Starts a new, empty thread; left out, the list has no "New conversation". */
  onNew?: () => void;
}

function label(thread: Thread): string {
  return thread.name || thread.summary || "Untitled";
}

/** The threads the transport lists; a click opens one. */
export function ThreadList({ threads, current, onOpen, onNew }: ThreadListProps) {
  const fresh = onNew && (
    <button type="button" className="thread-list-new" onClick={onNew}>
      New conversation
    </button>
  );
  if (threads.length === 0)
    return (
      <>
        {fresh}
        <div className="thread-list thread-list--empty">No conversations yet</div>
      </>
    );
  return (
    <>
      {fresh}
      <ul className="thread-list" aria-label="Conversations">
        {threads.map((thread) => {
          const id = thread.session_id ?? "";
          return (
            <li key={id}>
              <button
                type="button"
                className={`thread-list-item${id === current ? " is-current" : ""}${thread.unread ? " is-unread" : ""}`}
                aria-current={id === current ? "true" : undefined}
                onClick={() => onOpen(id)}
              >
                <span className="thread-list-name">{label(thread)}</span>
                {thread.has_paused_run && <span className="thread-list-waiting">Waiting on you</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
