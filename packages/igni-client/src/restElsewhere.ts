// What igni does for the page outside the runs its relay started: the rest of a
// run whose approval somebody else answered, streamed under the answer's own id,
// and a prompt sent during a run, which igni runs next under no id at all.

import type { ApprovalRequested } from "./approvals.js";
import type { Event } from "./events.js";

/** What a run streams; a broadcast without an id is the run's only when it is one of these. */
const RUN_EVENTS = new Set([
  "content_delta",
  "error",
  "model_completed",
  "reasoning_started",
  "requirement_details",
  "run_completed",
  "run_error",
  "run_paused",
  "run_started",
  "streaming_done",
  "task_created",
  "task_iteration",
  "task_state_updated",
  "task_updated",
  "tool_completed",
  "tool_error",
  "tool_started",
]);

/** Finds, among a session's broadcasts, the stream such a run goes on in. */
export class RestElsewhere {
  /** The stream's id; empty for a run igni let go on by itself, undefined until its first event. */
  private stream: string | undefined;
  private begun = false;
  private pausing = false;
  /** The approval this stream paused at last. */
  asked: ApprovalRequested | null = null;

  /** `queued`: wait for the run of a prompt igni queued, rather than the rest of one answered elsewhere. */
  constructor(readonly queued = false) {
    if (queued) this.stream = "";
  }

  /** Whether the broadcast is the run's (`"rest"`), the run's end without a last word (`"over"`), or neither. */
  read(event: Event | ApprovalRequested): "rest" | "over" | null {
    const raw = ("paused" in event ? event.paused : event) as { type?: string; id?: string };
    const id = raw.id ?? "";
    if (raw.type === "stream_end") {
      // A cancel ends a paused run with a bare `stream_end`; another id's is some other request's.
      if (id !== (this.stream ?? "") || (this.queued && !this.begun)) return null;
      if (!this.pausing) return "over";
      this.pausing = false;
      this.stream = undefined;
      return null;
    }
    if (this.stream === undefined) {
      if (!RUN_EVENTS.has(raw.type ?? "")) return null;
      this.stream = id;
    }
    if (id !== this.stream || (!id && !RUN_EVENTS.has(raw.type ?? ""))) return null;
    this.begun = true;
    if (raw.type === "run_paused") this.pausing = true;
    return "rest";
  }
}
