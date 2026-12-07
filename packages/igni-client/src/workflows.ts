// A session's workflows: igni's methods, and `follow()`, which reads a run from any point.
//
// `session.workflows` is igni's own `run`, `cancel`, `list`, `get`, `runs` and
// `events` (`SessionWorkflows`), and `follow()`: every event of one run from a
// point on, once each and in order, across the socket dropping and opening
// again. It reads what igni kept (`list_workflow_events`), then the run's
// `workflow_event` pushes, and reads again whenever the pushes skip a number.

import { SessionWorkflows } from "./api.generated.js";
import type { AsyncQueue } from "./asyncQueue.js";
import type { Caller } from "./calls.js";
import type { Connection } from "./connection.js";
import { RunInterrupted } from "./errors.js";
import type { WorkflowEventRecord } from "./models.generated.js";
import { Interruption, Resumption, Suspension, type StreamItem } from "./routing.js";

/** A run's state once it records nothing more. */
export const ENDED_STATES: ReadonlySet<string> = new Set(["completed", "failed", "cancelled", "interrupted"]);
/** The event types a run's last event has. */
export const LAST_EVENTS: ReadonlySet<string> = new Set(["workflow_completed", "workflow_failed"]);

/** How far a follow has read: the last `run_seq` yielded, and whether the run is over. */
interface Place {
  seq: number;
  ended: boolean;
}

/** Workflows: scripted runs this session starts, reads back and follows. */
export class Workflows extends SessionWorkflows {
  constructor(
    caller: Caller,
    private readonly conn: Connection,
  ) {
    super(caller);
  }

  /**
   * Every event of a run after `since`, in order, each once; ends with the run's last.
   *
   * `since` is the `run_seq` of the last event already seen: 0 (the default) reads
   * the run from its start, a report's `last_seq` (`get()`) from where the report
   * stopped. What igni kept comes first, then the run's pushes as they arrive.
   * When the socket drops and opens again, what was missed meanwhile is read back,
   * so nothing is skipped and nothing repeats; when igni moves, the new igni is
   * read from where the follow stood. Ends after `workflow_completed` or
   * `workflow_failed`, or once igni says the run is over without one
   * (`interrupted`). An unknown run throws `MethodFailed`.
   */
  async *follow(workflow_run_id: string, opts: { since?: number } = {}): AsyncGenerator<WorkflowEventRecord> {
    const router = this.conn.router;
    const streamId = router.newId("workflow-follow");
    // One queue: igni's messages as a listener, the socket's drops as a stream.
    const queue = router.listen();
    const items = queue as unknown as AsyncQueue<StreamItem>;
    router.openStream(streamId, items);
    const place: Place = { seq: opts.since ?? 0, ended: false };
    try {
      yield* this.readBack(workflow_run_id, place, items);
      while (!place.ended) {
        const item = await items.get();
        if (item instanceof Interruption && !(item.error instanceof RunInterrupted)) {
          throw item.error;
        }
        if (item instanceof Interruption) {
          // igni moved (a VM woken elsewhere): the new igni has the session's log.
          yield* this.readBack(workflow_run_id, place, items);
          continue;
        }
        if (item instanceof Suspension) {
          continue;
        }
        if (item instanceof Resumption) {
          yield* this.readBack(workflow_run_id, place, items);
          continue;
        }
        const pushed = recordOf(item, workflow_run_id);
        if (pushed === null || (pushed.run_seq ?? 0) <= place.seq) {
          continue;
        }
        if ((pushed.run_seq ?? 0) !== place.seq + 1) {
          yield* this.readBack(workflow_run_id, place, items);
          continue;
        }
        place.seq = pushed.run_seq ?? 0;
        place.ended = LAST_EVENTS.has(pushed.type);
        yield pushed;
      }
    } finally {
      router.closeStream(streamId);
      router.unlisten(queue);
    }
  }

  /** What igni kept after `place`, page by page; waits out a drop and reads again. */
  private async *readBack(
    workflow_run_id: string,
    place: Place,
    items: AsyncQueue<StreamItem>,
  ): AsyncGenerator<WorkflowEventRecord> {
    for (;;) {
      let page;
      try {
        page = await this.events(workflow_run_id, place.seq);
      } catch (error) {
        if (!(error instanceof RunInterrupted)) {
          throw error;
        }
        await reopened(items);
        continue;
      }
      for (const record of page.events) {
        const seq = record.run_seq ?? 0;
        if (seq <= place.seq) {
          continue;
        }
        place.seq = seq;
        place.ended = LAST_EVENTS.has(record.type);
        yield record;
      }
      if (page.more && page.events.length > 0) {
        continue;
      }
      if (ENDED_STATES.has(page.state) && place.seq >= page.last_seq) {
        place.ended = true;
      }
      return;
    }
  }
}

/** Wait for the socket to open again; throw if it will not. */
async function reopened(items: AsyncQueue<StreamItem>): Promise<void> {
  for (;;) {
    const item = await items.get();
    if (item instanceof Interruption && !(item.error instanceof RunInterrupted)) {
      throw item.error;
    }
    if (item instanceof Interruption || item instanceof Resumption) {
      return;
    }
  }
}

/** The run's record a push carries, or `null` for anything else. */
function recordOf(item: unknown, workflow_run_id: string): WorkflowEventRecord | null {
  const message = item as { type?: unknown; channel?: unknown; payload?: unknown };
  if (message.type !== "push_notification" || message.channel !== "workflow_event") {
    return null;
  }
  const payload = message.payload as WorkflowEventRecord | undefined;
  if (!payload || typeof payload !== "object" || payload.workflow_run_id !== workflow_run_id) {
    return null;
  }
  return payload;
}
