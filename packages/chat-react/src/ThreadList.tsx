/**
 * The threads the person may open, newest first, as the host's backend listed
 * them. Presentational: the chat opens the one picked (`useChat().openThread`).
 */

import type { Thread } from "./events.js";

export interface ThreadListProps {
  threads: readonly Thread[];
  current: string | null;
  onOpen: (threadId: string) => void;
}

function label(thread: Thread): string {
  return thread.name || thread.summary || "Untitled";
}

export function ThreadList({ threads, current, onOpen }: ThreadListProps) {
  if (threads.length === 0) return <div className="thread-list thread-list--empty">No conversations yet</div>;
  return (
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
  );
}
