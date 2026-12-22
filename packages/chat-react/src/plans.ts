/**
 * The plan pushes a chat folds in: `plan_submitted` adds a plan card,
 * `plan_decided` settles it, and `todos_updated` ticks its checklist off
 * (igni-app `pushChannels.ts`, `planTasks.ts`).
 */

import type { ChatItem, NewChatItem } from "./model.js";
import { PlanTaskList } from "./planTasks.js";
import type { ChatState } from "./reducer.js";
import { WirePayload } from "./wirePayload.js";

type Append = (state: ChatState, item: NewChatItem) => ChatState;
type ReplaceAt = (state: ChatState, index: number, item: ChatItem) => ChatState;

export function applyPlanPush(
  state: ChatState,
  channel: string,
  payload: unknown,
  append: Append,
  replaceAt: ReplaceAt,
): ChatState {
  const p = new WirePayload(payload);
  if (channel === "plan_submitted") {
    const plan = p.string("plan").trim();
    if (!plan) return state;
    return append(state, {
      kind: "plan",
      plan,
      state: "pending",
      tasks: PlanTaskList.parse(p.value("tasks")).tasks,
      runId: p.string("run_id"),
    });
  }
  if (channel === "plan_decided") {
    const runId = p.string("run_id");
    const decision = p.value("decision");
    if (!runId || (decision !== "approved" && decision !== "dismissed")) return state;
    return state.items.reduce<ChatState>(
      (next, it, index) => (it.kind === "plan" && it.runId === runId ? replaceAt(next, index, { ...it, state: decision }) : next),
      state,
    );
  }
  if (channel === "todos_updated") {
    // ``todo_write`` moved: every plan card's checklist follows.
    return state.items.reduce<ChatState>((next, it, index) => {
      if (it.kind !== "plan") return next;
      const merged = new PlanTaskList(it.tasks).mergeTodos(p.value("todos"));
      return merged.tasks === it.tasks ? next : replaceAt(next, index, { ...it, tasks: merged.tasks });
    }, state);
  }
  return state;
}
