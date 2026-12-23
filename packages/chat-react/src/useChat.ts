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
  | { type: "leaving"; clear: boolean }
  | { type: "opened"; turns: HistoryTurn[]; typed: Prompt[]; last: boolean }
  | { type: "stayed"; text: string; typed: Prompt[]; last: boolean }
  | { type: "failed"; text: string }
  | { type: "refused"; text: string };

interface Prompt {
  text: string;
  attachments: Attachment[];
}

/** The page on its way to another thread, one switch after another. */
interface Switch {
  /** The prompts typed since: the thread being opened gets them. */
  typed: Prompt[];
  /** Whether the thread opened. */
  done: Promise<boolean>;
}

/** The open thread's chat and, while the page moves on, what is shown in its place. */
interface View {
  chat: ChatState;
  leaving: { clear: boolean; typed: Prompt[] } | null;
}

const NOT_SENT = "Your message was not sent.";

const withPrompts = (state: ChatState, prompts: Prompt[]) =>
  prompts.reduce((on, prompt) => sent(on, prompt.text, prompt.attachments), state);

/** A further fold for events the package does not draw itself: the
 *  `visualize` entry's `foldVisualizeEvent`, or a host's own. */
export type Fold = (state: ChatState, event: ChatEvent) => ChatState;

function shown({ chat, leaving }: View): ChatState {
  return leaving ? withPrompts(leaving.clear ? EMPTY : chat, leaving.typed) : chat;
}

function viewReducer(view: View, action: Action, fold?: Fold): View {
  const { chat, leaving } = view;
  switch (action.type) {
    case "leaving":
      return { chat, leaving: { clear: action.clear, typed: [] } };
    case "sent": {
      if (!leaving) break;
      const { text, attachments } = action;
      return { chat, leaving: { ...leaving, typed: [...leaving.typed, { text, attachments }] } };
    }
    case "opened":
    case "stayed":
      return { chat: chatReducer(chat, action, fold), leaving: action.last ? null : leaving };
  }
  return { chat: chatReducer(chat, action, fold), leaving };
}

function chatReducer(state: ChatState, action: Action, fold?: Fold): ChatState {
  switch (action.type) {
    case "leaving":
      return state;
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
      return withPrompts(fromHistory(action.turns), action.typed);
    case "stayed": {
      const said = reduce(withPrompts(state, action.typed), { type: "error", text: action.text });
      const all = action.typed.length ? reduce(said, { type: "error", text: NOT_SENT }) : said;
      return { ...all, running: state.running };
    }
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
  const reducer = useCallback((view: View, action: Action) => viewReducer(view, action, fold), [fold]);
  const [view, dispatch] = useReducer(reducer, { chat: EMPTY, leaving: null });
  const state = useMemo(() => shown(view), [view]);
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

  // The newest switch still going, and the thread the backend is in (`threadId` is the one on screen).
  const switching = useRef<Switch | null>(null);
  const current = useRef<string | null>(null);

  /** Move the page to another thread, after any switch still going; one refused leaves it where it was. */
  const switchTo = useCallback(async (clear: boolean, open: () => Promise<{ id: string | null; turns: HistoryTurn[] }>) => {
    const before = switching.current?.done;
    const typed: Prompt[] = [];
    dispatch({ type: "leaving", clear });
    if (clear) setThreadId(null);
    const mine: Switch = {
      typed,
      done: (async () => {
        await before;
        let last = true;
        try {
          const { id, turns } = await open();
          current.current = id;
          last = switching.current?.typed === typed;
          dispatch({ type: "opened", turns, typed, last });
          return true;
        } catch (error) {
          last = switching.current?.typed === typed;
          dispatch({ type: "stayed", text: messageOf(error), typed, last });
          return false;
        } finally {
          if (last) {
            switching.current = null;
            setThreadId(current.current);
          }
        }
      })(),
    };
    switching.current = mine;
    return mine.done;
  }, []);

  /** Show a prompt at once and hand it to the backend, once the thread it was typed for is open. */
  const deliver = useCallback(async (prompt: Prompt, command: () => Promise<void>) => {
    lastPrompt.current = prompt.text;
    dispatch({ type: "sent", ...prompt });
    const going = switching.current;
    if (going) {
      going.typed.push(prompt);
      if (!(await going.done)) return;
    }
    try {
      await command();
    } catch (error) {
      dispatch({ type: "failed", text: messageOf(error) });
    }
  }, []);

  const send = useCallback(
    (text: string, attachments: Attachment[] = []) => deliver({ text, attachments }, () => transport.send(text, attachments)),
    [transport, deliver],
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
        // What is on screen to stop is a prompt that has not left yet.
        if (switching.current?.typed.length && !(await switching.current.done)) return;
        await transport.cancel();
        dispatch({ type: "stopped" });
      }),
    [transport, attempt],
  );

  const retry = useCallback(async () => {
    const text = lastPrompt.current;
    if (text) await deliver({ text, attachments: [] }, () => transport.retry(text));
  }, [transport, deliver]);

  const upload = useCallback((file: File) => transport.upload(file), [transport]);

  const refreshThreads = useCallback(
    () =>
      attempt(async () => {
        if (transport.listThreads) setThreads(await transport.listThreads());
      }),
    [transport, attempt],
  );

  const openThread = useCallback(
    async (id: string) => {
      const open = transport.openThread?.bind(transport);
      if (open) await switchTo(false, async () => ({ id, turns: await open(id) }));
    },
    [transport, switchTo],
  );

  const newThread = useCallback(async () => {
    const make = transport.newThread?.bind(transport);
    if (!make) return;
    // Cleared now, not when the backend answers: a prompt typed meanwhile belongs to the new thread.
    if (await switchTo(true, async () => ({ id: (await make())?.session_id ?? null, turns: [] }))) await refreshThreads();
  }, [transport, switchTo, refreshThreads]);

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
