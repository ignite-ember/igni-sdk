/**
 * Folds igni's wire events into the chat's items: a pure reducer over
 * immutable state, adapted from igni-app's `ServerMessageReducer`,
 * `ChatTranscript.appendText` and `historyTurnMapper`. Same matching rules: a
 * tool result closes its run's oldest running call, a streamed piece of text
 * extends the reply (or the thinking) it continues, an approval stays on screen
 * as a card until answered here or resolved elsewhere.
 */

import type {
  ApprovalDecision,
  ChatEvent,
  ContentDelta,
  HistoryTurn,
  RequirementDetails,
  RequirementResolved,
  RunPaused,
  ToolCompleted,
  ToolError,
  ToolStarted,
} from "./events.js";
import type { AssistantInterrupted, Attachment, ChatItem, NewChatItem, ToolItem, UserItem } from "./model.js";
import { PlanTaskList } from "./planTasks.js";
import { applyPlanPush } from "./plans.js";

/** What a chat holds: its items, and whether a run is going. */
export interface ChatState {
  /** The conversation's rows, oldest first. */
  readonly items: readonly ChatItem[];
  /** A run is streaming: the composer shows Stop instead of Send. */
  readonly running: boolean;
  /** The next item's id. */
  readonly nextId: number;
}

/** A conversation with nothing in it. */
export const EMPTY: ChatState = Object.freeze({ items: Object.freeze([]), running: false, nextId: 1 });

/** igni-core wraps a tool's text for the model in `<untrusted_tool_output
 *  nonce=…>`; the person reads it without (igni-app `toolOutput.ts`). */
const WRAPPED = /^<untrusted_tool_output nonce=([0-9a-f]+)>\n([\s\S]*?)\n<\/untrusted_tool_output nonce=\1>/;

/** A tool's output as the person reads it, without the wrapper the model sees. */
export function toolOutputForDisplay(text: string): string {
  return text.replace(WRAPPED, "$2");
}

function append(state: ChatState, item: NewChatItem): ChatState {
  return {
    ...state,
    items: [...state.items, { ...item, id: state.nextId } as ChatItem],
    nextId: state.nextId + 1,
  };
}

function replaceAt(state: ChatState, index: number, item: ChatItem): ChatState {
  const items = state.items.slice();
  items[index] = item;
  return { ...state, items };
}

function lastIndex(items: readonly ChatItem[], test: (it: ChatItem) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) {
    if (test(items[i]!)) return i;
  }
  return -1;
}

const isRunningTool = (it: ChatItem): it is ToolItem => it.kind === "tool" && it.status === "running";

/** The person's own message, as the chat shows it before igni answers. */
export function sent(state: ChatState, text: string, attachments: Attachment[] = []): ChatState {
  const item: Omit<UserItem, "id"> = { kind: "user", text, ...(attachments.length ? { attachments } : {}) };
  return { ...append(state, item), running: true };
}

/** The approval card answered here: it shows the answer was given and waits no more. */
export function answered(state: ChatState, itemId: number, decisions: ApprovalDecision[]): ChatState {
  const index = state.items.findIndex((it) => it.id === itemId && it.kind === "approval");
  const item = state.items[index];
  if (!item || item.kind !== "approval") return state;
  const editsSent = decisions.filter((d) => d.edited_args).map((d) => d.requirement_id);
  const { refusal: _refusal, ...rest } = item;
  return replaceAt(state, index, { ...rest, state: "answered", editsSent });
}

/** The answer never reached igni (the backend refused the call): the card waits again, as it was. */
export function unanswered(state: ChatState, itemId: number): ChatState {
  const index = state.items.findIndex((it) => it.id === itemId && it.kind === "approval");
  const item = state.items[index];
  if (!item || item.kind !== "approval" || item.state !== "answered") return state;
  return replaceAt(state, index, { ...item, state: "pending", editsSent: [] });
}

/** igni refused changed arguments: nothing was answered, and the card that sent them waits again. */
function onEditRefused(state: ChatState, text: string): ChatState | null {
  const index = lastIndex(state.items, (it) => it.kind === "approval" && !!it.editsSent?.length);
  const item = state.items[index];
  if (!item || item.kind !== "approval") return null;
  return replaceAt(state, index, { ...item, state: "pending", editsSent: [], refusal: text });
}

/** The latest reply marked as cut off (stopped, failed or abandoned). */
export function interrupted(state: ChatState, reason: AssistantInterrupted): ChatState {
  const index = lastIndex(state.items, (it) => it.kind === "assistant");
  const item = state.items[index];
  const done = { ...state, running: false };
  if (!item || item.kind !== "assistant" || item.interrupted === reason) return done;
  return replaceAt(done, index, { ...item, interrupted: reason });
}

/** The conversation after one more event. */
export function reduce(state: ChatState, event: ChatEvent): ChatState {
  switch (event.type) {
    case "content_delta":
      return onContentDelta(state, event);
    case "tool_started":
      return onToolStarted(state, event);
    case "tool_completed":
      return onToolCompleted(state, event);
    case "tool_error":
      return onToolError(state, event);
    case "run_started":
      return event.parent_run_id ? state : stampRun({ ...state, running: true }, event.run_id ?? "");
    case "run_completed":
      return event.parent_run_id ? state : { ...state, running: false };
    case "run_error":
      return { ...interrupted(append(state, { kind: "error", text: event.error ?? "" }), "errored"), running: false };
    case "run_stopped":
      return state.running ? interrupted(state, "cancelled") : state;
    case "run_paused":
      return onRunPaused(state, event);
    case "requirement_details":
      return onRequirementDetails(state, event);
    case "requirement_resolved":
      return onRequirementResolved(state, event);
    case "info":
      return event.text ? append(state, { kind: "info", text: event.text }) : state;
    case "error":
      if (event.code === "edit_refused") {
        const refused = onEditRefused(state, event.text ?? "");
        if (refused) return refused;
      }
      return event.text ? append(state, { kind: "error", text: event.text }) : state;
    case "push_notification":
      return applyPlanPush(state, event.channel ?? "", event.payload, append, replaceAt);
    default:
      return state;
  }
}

/** igni has split thinking from the reply; each extends its own kind. */
function onContentDelta(state: ChatState, msg: ContentDelta): ChatState {
  const text = msg.text ?? "";
  if (!text) return state;
  const thinking = !!msg.is_thinking;
  const at = state.items.length - 1;
  const last = state.items[at];
  if (thinking && last?.kind === "thinking") return replaceAt(state, at, { ...last, text: last.text + text });
  if (!thinking && last?.kind === "assistant") return replaceAt(state, at, { ...last, text: last.text + text });
  return append(state, thinking ? { kind: "thinking", text } : { kind: "assistant", text });
}

function onToolStarted(state: ChatState, msg: ToolStarted): ChatState {
  return append(state, {
    kind: "tool",
    runId: msg.run_id ?? "",
    name: msg.tool_name ?? "",
    friendlyName: msg.friendly_name || undefined,
    args: msg.args_summary ?? "",
    status: "running",
    result: "",
    isError: false,
    diffRows: null,
  });
}

/** The call a result closes: its run's oldest call still running (calls of one
 *  turn start together and report in that order), else the latest running one. */
function runningToolOf(state: ChatState, runId: string): number {
  const index = runId ? state.items.findIndex((it) => isRunningTool(it) && it.runId === runId) : -1;
  return index >= 0 ? index : lastIndex(state.items, isRunningTool);
}

function onToolCompleted(state: ChatState, msg: ToolCompleted): ChatState {
  const index = runningToolOf(state, msg.run_id ?? "");
  const item = state.items[index];
  if (!item || item.kind !== "tool") return state;
  return replaceAt(state, index, {
    ...item,
    status: msg.is_rejected ? "rejected" : msg.is_error ? "error" : "done",
    result: toolOutputForDisplay(msg.full_result || msg.summary || ""),
    isError: !!msg.is_error,
    diffRows: msg.diff_rows ?? null,
  });
}

/** A failed call's `tool_completed` is followed by a `tool_error` saying the
 *  same thing: that call is already marked. */
function onToolError(state: ChatState, msg: ToolError): ChatState {
  const said = toolOutputForDisplay(msg.error ?? "").trim();
  const failed = lastIndex(
    state.items,
    (it) =>
      it.kind === "tool" &&
      it.status !== "running" &&
      it.runId === (msg.run_id ?? "") &&
      !!said &&
      toolOutputForDisplay(it.result).trim() === said,
  );
  const done = state.items[failed];
  if (done && done.kind === "tool") {
    return done.status === "error" ? state : replaceAt(state, failed, { ...done, status: "error", isError: true });
  }
  const index = runningToolOf(state, msg.run_id ?? "");
  const item = state.items[index];
  if (!item || item.kind !== "tool") return append(state, { kind: "error", text: msg.error ?? "" });
  return replaceAt(state, index, { ...item, status: "error", result: msg.error ?? "", isError: true });
}

/** A top-level run stamps its id on the latest message that has none. */
function stampRun(state: ChatState, runId: string): ChatState {
  if (!runId) return state;
  const index = lastIndex(state.items, (it) => it.kind === "user" && !it.runId);
  const item = state.items[index];
  if (!item || item.kind !== "user") return state;
  return replaceAt(state, index, { ...item, runId });
}

function onRunPaused(state: ChatState, msg: RunPaused): ChatState {
  const requirements = msg.requirements ?? [];
  if (!requirements.length) return state;
  return append(state, {
    kind: "approval",
    runId: msg.run_id ?? "",
    requirements,
    state: "pending",
    resolved: [],
  });
}

function onRequirementDetails(state: ChatState, msg: RequirementDetails): ChatState {
  const index = lastIndex(
    state.items,
    (it) => it.kind === "approval" && it.requirements.some((r) => r.requirement_id === msg.requirement_id),
  );
  const item = state.items[index];
  if (!item || item.kind !== "approval") return state;
  return replaceAt(state, index, {
    ...item,
    requirements: item.requirements.map((r) =>
      r.requirement_id === msg.requirement_id ? { ...r, details: msg.details ?? "", details_pending: false } : r,
    ),
  });
}

/** Answered by another client, or withdrawn with its run: once every call of a
 *  card is resolved and it was not answered here, it waits no more. */
function onRequirementResolved(state: ChatState, msg: RequirementResolved): ChatState {
  const id = msg.requirement_id ?? "";
  const index = lastIndex(
    state.items,
    (it) => it.kind === "approval" && it.requirements.some((r) => r.requirement_id === id),
  );
  const item = state.items[index];
  if (!item || item.kind !== "approval") return state;
  const resolved = item.resolved.includes(id) ? item.resolved : [...item.resolved, id];
  const all = item.requirements.every((r) => resolved.includes(r.requirement_id ?? ""));
  const changes = msg.edited
    ? { ...item.changes, [id]: { before: msg.original_args ?? null, after: msg.edited_args ?? null } }
    : item.changes;
  return replaceAt(state, index, {
    ...item,
    resolved,
    ...(changes ? { changes } : {}),
    ...(item.editsSent?.includes(id) ? { editsSent: item.editsSent.filter((r) => r !== id) } : {}),
    state: all && item.state === "pending" ? "withdrawn" : item.state,
  });
}

/** A thread's past turns as items (`get_chat_history`), for opening it. */
export function fromHistory(turns: readonly HistoryTurn[]): ChatState {
  let state: ChatState = EMPTY;
  for (const turn of turns) {
    const text = turn.content ?? "";
    switch (turn.role) {
      case "user":
        state = append(state, { kind: "user", text, ...(turn.run_id ? { runId: turn.run_id } : {}) });
        break;
      case "assistant":
        state = text ? append(state, { kind: "assistant", text }) : state;
        break;
      case "thinking":
        state = text ? append(state, { kind: "thinking", text }) : state;
        break;
      case "tool":
        state = append(state, {
          kind: "tool",
          runId: turn.run_id ?? "",
          name: turn.tool_name ?? "",
          friendlyName: turn.friendly_name || undefined,
          args: turn.args ?? "",
          status: turn.is_rejected ? "rejected" : turn.is_error ? "error" : "done",
          result: toolOutputForDisplay(text),
          isError: !!turn.is_error,
          diffRows: null,
        });
        break;
      default:
        break;
    }
  }
  return state;
}

/** Exported for the visualize entry, which folds its own push in. */
export const internals = { append, replaceAt, lastIndex };

/** The plan tasks parser, for a host that draws its own plan card. */
export { PlanTaskList };
