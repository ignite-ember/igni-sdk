/**
 * One entry in the conversation, as a plain immutable value: the item kinds of
 * igni's own chat window that a host's chat shows, copied from igni-app's
 * `chat/chatItem.ts`. React state holds them and the renderer compares them by
 * reference.
 */

import type { PlanTask } from "./planTasks.js";
import type { JsonValue, Requirement } from "./events.js";

/** A row of a file edit's diff, as `tool_completed.diff_rows` carries it. */
export type DiffRow = [string, string];

/** Why an assistant turn did not complete. `cancelled`: stopped by the person;
 *  `errored`: the agent raised; `abandoned`: the stream ended with no end. */
export type AssistantInterrupted = "cancelled" | "errored" | "abandoned";

/** `rejected`: never ran, refused at approval. */
export type ToolStatus = "running" | "done" | "error" | "rejected";

/** A file the person attached, as `upload` answered for it. */
export interface Attachment {
  name: string;
  /** The stored path, or an `attachment:<id>` reference. */
  path: string;
}

export interface UserItem {
  kind: "user";
  id: number;
  text: string;
  attachments?: Attachment[];
  /** The run that answered it, once `run_started` names one. */
  runId?: string;
}

export interface AssistantItem {
  kind: "assistant";
  id: number;
  text: string;
  /** Set when the turn did not complete normally. */
  interrupted?: AssistantInterrupted;
}

export interface ThinkingItem {
  kind: "thinking";
  id: number;
  text: string;
}

export interface ToolItem {
  kind: "tool";
  id: number;
  runId: string;
  /** The tool's name, as the model called it: what `renderTool` is keyed by. */
  name: string;
  /** A display name, when igni has one. */
  friendlyName?: string;
  args: string;
  status: ToolStatus;
  result: string;
  isError: boolean;
  diffRows: DiffRow[] | null;
}

export interface InfoItem {
  kind: "info";
  id: number;
  text: string;
}

export interface ErrorItem {
  kind: "error";
  id: number;
  text: string;
}

/** A run paused on tool calls waiting for a person's answer (`run_paused`). */
export interface ApprovalItem {
  kind: "approval";
  id: number;
  runId: string;
  requirements: Requirement[];
  /** `pending` until answered here, or resolved elsewhere (`requirement_resolved`). */
  state: "pending" | "answered" | "withdrawn";
  /** The requirement ids igni says are resolved. */
  resolved: string[];
  /** Calls answered here with changed arguments, until igni accepts or refuses them. */
  editsSent?: string[];
  /** Why igni refused the last changed arguments; the card waits again. */
  refusal?: string;
  /** The calls that ran with changed arguments: what the model asked, and what ran. */
  changes?: Record<string, ApprovalChange>;
}

/** One call the person changed before allowing it. */
export interface ApprovalChange {
  before: Record<string, JsonValue> | null;
  after: Record<string, JsonValue> | null;
}

/** A plan submitted through `exit_plan_mode` (`plan_submitted` push). */
export interface PlanItem {
  kind: "plan";
  id: number;
  plan: string;
  state: "pending" | "approved" | "dismissed";
  tasks: PlanTask[];
  runId: string;
}

/** A json-render card, drawn by the optional `@ignite-ember/chat-react/visualize`
 *  entry. `specId` is the dedupe key: a later spec with the same id replaces it. */
export interface VisualizationItem {
  kind: "visualization";
  id: number;
  specId: string;
  spec: unknown;
  title: string;
  sourceAgent: string;
  fromExtension?: string;
  notices?: string[];
  revision?: number;
  final?: boolean;
}

export type ChatItem =
  | UserItem
  | AssistantItem
  | ThinkingItem
  | ToolItem
  | InfoItem
  | ErrorItem
  | ApprovalItem
  | PlanItem
  | VisualizationItem;

export type ChatItemOf<K extends ChatItem["kind"]> = Extract<ChatItem, { kind: K }>;

/** An item before the chat gives it its id. */
export type NewChatItem = ChatItem extends infer T ? (T extends ChatItem ? Omit<T, "id"> : never) : never;
