/**
 * The igni wire events a chat draws, as the host's backend relays them.
 *
 * These are the shapes of `ServerEvent` in `@ignite-ember/igni-client`
 * (`models.generated.ts`), written out here so a browser app needs no Node
 * package to type them. `events.test.ts` holds each one assignable from
 * igni-client's own type, so they cannot drift apart.
 */

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** Fields every message igni sends may carry. */
interface Envelope {
  id?: string;
  session_id?: string;
  event_seq?: number;
}

export interface ContentDelta extends Envelope {
  type?: "content_delta";
  text?: string;
  is_thinking?: boolean;
}

export interface ToolStarted extends Envelope {
  type?: "tool_started";
  run_id?: string;
  parent_run_id?: string;
  tool_name?: string;
  friendly_name?: string;
  args_summary?: string;
}

export interface ToolCompleted extends Envelope {
  type?: "tool_completed";
  run_id?: string;
  parent_run_id?: string;
  summary?: string;
  full_result?: string;
  diff_rows?: Array<[string, string]> | null;
  is_error?: boolean;
  is_rejected?: boolean;
}

export interface ToolError extends Envelope {
  type?: "tool_error";
  run_id?: string;
  parent_run_id?: string;
  error?: string;
}

export interface RunStarted extends Envelope {
  type?: "run_started";
  run_id?: string;
  parent_run_id?: string;
  agent_name?: string;
  model?: string;
}

export interface RunCompleted extends Envelope {
  type?: "run_completed";
  run_id?: string;
  parent_run_id?: string;
  duration?: number;
}

export interface StreamingDone extends Envelope {
  type?: "streaming_done";
  run_id?: string;
}

export interface RunError extends Envelope {
  type?: "run_error";
  error?: string;
  code?: string;
}

/** The run ended without a last word of igni's, as a cancelled one does. The relay
 *  in `@ignite-ember/igni-client` says so; igni itself has no such event. */
export interface RunStopped extends Envelope {
  type?: "run_stopped";
}

/** One tool call waiting for a person's answer. */
export interface Requirement extends Envelope {
  type?: "hitl_request";
  requirement_id?: string;
  tool_name?: string;
  friendly_name?: string;
  tool_args?: Record<string, JsonValue>;
  details?: string;
  details_pending?: boolean;
  agent_path?: string[];
  /** Whether the person may change the call's arguments before allowing it once. */
  editable?: boolean;
}

export interface RunPaused extends Envelope {
  type?: "run_paused";
  run_id?: string;
  parent_run_id?: string;
  requirements?: Requirement[];
}

export interface RequirementDetails extends Envelope {
  type?: "requirement_details";
  requirement_id?: string;
  details?: string;
}

export interface RequirementResolved extends Envelope {
  type?: "requirement_resolved";
  requirement_id?: string;
  /** The call ran with arguments the person changed. */
  edited?: boolean;
  /** For an edited call: the arguments the model asked for. */
  original_args?: Record<string, JsonValue> | null;
  /** For an edited call: the arguments it ran with. */
  edited_args?: Record<string, JsonValue> | null;
}

export interface InfoMessage extends Envelope {
  type?: "info";
  text?: string;
}

export interface ErrorMessage extends Envelope {
  type?: "error";
  text?: string;
  code?: string;
}

export interface StreamEnd extends Envelope {
  type?: "stream_end";
}

export interface PushNotification extends Envelope {
  type?: "push_notification";
  channel?: string;
  payload?: unknown;
}

/** Every event the chat folds in; any other `type` is ignored. */
export type ChatEvent =
  | ContentDelta
  | ToolStarted
  | ToolCompleted
  | ToolError
  | RunStarted
  | RunCompleted
  | StreamingDone
  | RunError
  | RunStopped
  | RunPaused
  | RequirementDetails
  | RequirementResolved
  | InfoMessage
  | ErrorMessage
  | StreamEnd
  | PushNotification;

/** The answer to one approval request, as `hitl_response_batch` carries it. */
export interface ApprovalDecision {
  requirement_id: string;
  action: "confirm" | "reject";
  /** `once`, `always` or `similar` with `confirm`; `once` or `deny` with `reject`. */
  choice: "once" | "always" | "similar" | "deny";
  /** With `confirm` and `once` on an `editable` call: the arguments to run it with instead. */
  edited_args?: Record<string, JsonValue> | null;
}

/** One past turn, as `get_chat_history` answers it (its common fields). */
export interface HistoryTurn {
  role?: string;
  content?: string;
  run_id?: string;
  tool_name?: string;
  friendly_name?: string;
  args?: string;
  is_error?: boolean;
  is_rejected?: boolean;
}

/** One thread in the list, as `list_sessions` answers it (its common fields). */
export interface Thread {
  session_id?: string;
  name?: string;
  summary?: string;
  updated_at?: number;
  last_message_at?: number;
  unread?: boolean;
  has_paused_run?: boolean;
}
