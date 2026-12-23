/**
 * The headless chat: state folded from a `ChatTransport`'s events, and the
 * commands a chat's parts call. Draw it with the package's components, or
 * with your own.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import type { ApprovalDecision, ChatEvent, HistoryTurn, Thread } from "./events.js";
import type { Attachment } from "./model.js";
import { answered, EMPTY, fromHistory, interrupted, reduce, sent, unanswered, type ChatState } from "./reducer.js";
import type { ChatTransport } from "./transport.js";

type Action =
  | { type: "event"; event: ChatEvent }
  | { type: "sent"; text: string; attachments: Attachment[] }
  | { type: "answered"; itemId: number; decisions: ApprovalDecision[] }
  | { type: "unanswered"; itemId: number }
  | { type: "stopped" }
  | { type: "opened"; turns: HistoryTurn[] }
  | { type: "failed"; text: string }
  | { type: "refused"; text: string };

/** A further fold for events the package does not draw itself: the
 *  `visualize` entry's `foldVisualizeEvent`, or a host's own. */
export type Fold = (state: ChatState, event: ChatEvent) => ChatState;

function chatReducer(state: ChatState, action: Action, fold?: Fold): ChatState {
  switch (action.type) {
    case "event": {
      const next = reduce(state, action.event);
      return fold ? fold(next, action.event) : next;
    }
    case "sent":
      return sent(state, action.text, action.attachments);
    case "answered":
      return answered(state, action.itemId, action.decisions);
    case "unanswered":
      return unanswered(state, action.itemId);
    case "stopped":
      return interrupted(state, "cancelled");
    case "opened":
      return fromHistory(action.turns);
    case "failed":
      return reduce({ ...state, running: false }, { type: "error", text: action.text });
    case "refused":
      return reduce(state, { type: "error", text: action.text });
  }
}

/** The chat's commands. Each resolves; one the backend refused is said in
 *  the conversation as an error, and changes nothing else. `upload` alone
 *  rejects, for the composer to say which file it could not attach. */
export interface ChatController {
  /** The conversation as drawn: its items, and whether a run is going. */
  state: ChatState;
  /** The threads the person may open, as `refreshThreads` last read them. */
  threads: Thread[];
  /** The open thread; null before one is opened. */
  threadId: string | null;
  /** Send a prompt with files `upload` stored. */
  send(text: string, attachments?: Attachment[]): Promise<void>;
  /** Answer the approval card `itemId` of run `runId`. */
  approve(itemId: number, runId: string, decisions: ApprovalDecision[]): Promise<void>;
  /** Stop the run going. */
  stop(): Promise<void>;
  /** Send the last prompt again, superseding the run that was cut off. */
  retry(): Promise<void>;
  /** Store a file for the next prompt; rejects when it cannot. */
  upload(file: File): Promise<Attachment>;
  /** Open `threadId` and show its past turns. */
  openThread(threadId: string): Promise<void>;
  /** Start a new, empty thread (when the transport can), and list the threads again. */
  newThread(): Promise<void>;
  /** Read the thread list again. */
  refreshThreads(): Promise<void>;
  /** Approve or dismiss the plan run `runId` submitted. */
  decidePlan(runId: string, decision: "approve" | "dismiss"): Promise<void>;
  /** Counts igni's `permission_mode_changed` pushes in the stream: the mode is read again on each. */
  modeChanges: number;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** How `useChat` folds events. */
export interface UseChatOptions {
  /** Folds events the package does not draw itself into the chat. */
  fold?: Fold;
}

/** The conversation over one transport: its state and every action on it. */
export function useChat(transport: ChatTransport, options: UseChatOptions = {}): ChatController {
  const { fold } = options;
  const reducer = useCallback((state: ChatState, action: Action) => chatReducer(state, action, fold), [fold]);
  const [state, dispatch] = useReducer(reducer, EMPTY);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const lastPrompt = useRef("");

  const [modeChanges, setModeChanges] = useState(0);

  useEffect(
    () =>
      transport.subscribe((event) => {
        dispatch({ type: "event", event });
        if (event.type === "push_notification" && event.channel === "permission_mode_changed") {
          setModeChanges((n) => n + 1);
        }
      }),
    [transport],
  );

  // A thread being opened or made: what is sent meanwhile goes to it, once the backend has switched.
  const switching = useRef<Promise<unknown> | null>(null);
  const switched = useCallback(async () => {
    while (switching.current) await switching.current.catch(() => {});
  }, []);

  const send = useCallback(
    async (text: string, attachments: Attachment[] = []) => {
      lastPrompt.current = text;
      dispatch({ type: "sent", text, attachments });
      try {
        if (switching.current) await switched();
        await transport.send(text, attachments);
      } catch (error) {
        dispatch({ type: "failed", text: messageOf(error) });
      }
    },
    [transport, switched],
  );

  /** Runs a command; a refusal is said in the conversation. */
  const attempt = useCallback(async (command: () => Promise<void>) => {
    try {
      await command();
    } catch (error) {
      dispatch({ type: "refused", text: messageOf(error) });
    }
  }, []);

  const approve = useCallback(
    (itemId: number, runId: string, decisions: ApprovalDecision[]) =>
      attempt(async () => {
        // Marked answered before the backend replies: igni may refuse an edit (and
        // the card wait again) before this call returns, and that must not be undone.
        dispatch({ type: "answered", itemId, decisions });
        try {
          await transport.approve(runId, decisions);
        } catch (error) {
          dispatch({ type: "unanswered", itemId });
          throw error;
        }
      }),
    [transport, attempt],
  );

  const stop = useCallback(
    () =>
      attempt(async () => {
        await transport.cancel();
        dispatch({ type: "stopped" });
      }),
    [transport, attempt],
  );

  const retry = useCallback(async () => {
    if (!lastPrompt.current) return;
    dispatch({ type: "sent", text: lastPrompt.current, attachments: [] });
    try {
      await transport.retry(lastPrompt.current);
    } catch (error) {
      dispatch({ type: "failed", text: messageOf(error) });
    }
  }, [transport]);

  const upload = useCallback((file: File) => transport.upload(file), [transport]);

  const refreshThreads = useCallback(
    () =>
      attempt(async () => {
        if (transport.listThreads) setThreads(await transport.listThreads());
      }),
    [transport, attempt],
  );

  const openThread = useCallback(
    (id: string) =>
      attempt(async () => {
        if (!transport.openThread) return;
        const opening = transport.openThread(id);
        switching.current = opening;
        try {
          const turns = await opening;
          setThreadId(id);
          dispatch({ type: "opened", turns });
        } finally {
          if (switching.current === opening) switching.current = null;
        }
      }),
    [transport, attempt],
  );

  const newThread = useCallback(
    () =>
      attempt(async () => {
        if (!transport.newThread) return;
        // Cleared now, not when the backend answers: a prompt typed meanwhile belongs to the new thread.
        dispatch({ type: "opened", turns: [] });
        setThreadId(null);
        const making = transport.newThread();
        switching.current = making;
        let made: Awaited<typeof making>;
        try {
          made = await making;
        } finally {
          if (switching.current === making) switching.current = null;
        }
        if (made && made.session_id) setThreadId(made.session_id);
        if (transport.listThreads) setThreads(await transport.listThreads());
      }),
    [transport, attempt],
  );

  const decidePlan = useCallback(
    (runId: string, decision: "approve" | "dismiss") =>
      attempt(async () => {
        await transport.decidePlan?.(runId, decision);
      }),
    [transport, attempt],
  );

  return useMemo(
    () => ({ state, threads, threadId, send, approve, stop, retry, upload, openThread, newThread, refreshThreads, decidePlan, modeChanges }),
    [state, threads, threadId, send, approve, stop, retry, upload, openThread, newThread, refreshThreads, decidePlan, modeChanges],
  );
}
