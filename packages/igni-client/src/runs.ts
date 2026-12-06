// A run: one prompt, followed from the first token to the end, approvals included.
//
// A run is a stream of events across every stream it opens: the prompt's, and one
// for each answered approval.
//
// A run outlives a dropped socket. When Fleet's socket drops and is opened again,
// the run goes on in igni, and so does its stream: once the client has attached
// its sessions again it asks after the run. Still going, or waiting on an
// approval, the run is followed on — an approval igni asked for while the socket
// was down is offered then, as the attach shows it again. Over while the socket
// was down, the stream ends with RunInterrupted: its end was lost. igni keeps
// nothing for a client that was away, so what it streamed in that gap is not seen.

import * as access from "./access.js";
import { ApprovalRequested } from "./approvals.js";
import { AsyncQueue } from "./asyncQueue.js";
import type { Connection } from "./connection.js";
import { IgniClientError, NotAllowed, RunInterrupted } from "./errors.js";
import type { Event } from "./events.js";
import type { HitlDecision, RunPaused, SessionStates } from "./models.generated.js";
import { Interruption, Resumption, Suspension } from "./routing.js";
import type { StreamItem } from "./routing.js";
import type { WireMessage } from "./wire.js";

export type RunItem = Event | ApprovalRequested;

/** Follows one run across the streams it opens: the prompt's, and each approval's. */
export class Run {
  private readonly queue = new AsyncQueue<StreamItem>();
  private readonly open = new Set<string>();
  private readonly answers = new Set<string>();
  private pending: ApprovalRequested | null = null;
  // Every tool call offered for approval: an attach showing one again is no new pause.
  private readonly offered = new Set<string>();
  // A resume found the session idle: a stream still open once the queue is read lost its end.
  private endLost = false;

  constructor(
    private readonly conn: Connection,
    private readonly sessionId: string,
  ) {}

  async *stream(frame: WireMessage): AsyncGenerator<RunItem> {
    try {
      await this.startStream(frame);
      while (this.open.size) {
        if (this.endLost && this.queue.empty) {
          throw new RunInterrupted(
            `the connection to ${this.conn.target.describe()} dropped and the run ended ` +
              "while it was down; it may have finished",
          );
        }
        const item = await this.queue.get();
        if (item instanceof Interruption) {
          throw item.error;
        }
        if (item instanceof Suspension) {
          continue;
        }
        if (item instanceof Resumption) {
          this.endLost = !(await this.stillGoing());
          continue;
        }
        if (item.type === "error" && item.id && this.answers.has(item.id)) {
          throw new NotAllowed(String((item as { text?: unknown }).text ?? "") || "igni refused the approval");
        }
        if (item.type === "stream_end") {
          const id = item.id ?? "";
          this.open.delete(id);
          this.conn.router.closeStream(id);
          continue;
        }
        if (item.type === "run_paused") {
          yield* this.paused(item as unknown as RunPaused);
          continue;
        }
        if (item.type === "requirement_details" && this.pending) {
          const rid = (item as { requirement_id?: string }).requirement_id;
          for (const requirement of this.pending.requirements) {
            if (requirement.requirement_id === rid) {
              requirement.details = String((item as { details?: unknown }).details ?? "");
              requirement.details_pending = false;
            }
          }
        }
        yield item as unknown as Event;
      }
    } finally {
      for (const id of this.open) {
        this.conn.router.closeStream(id);
      }
      this.open.clear();
    }
  }

  /**
   * Offer a pause — once: an attach showing it again after a drop offers nothing
   * new. A pause an attach showed again carries the attach's id, not one of this
   * run's streams: igni is waiting, so every stream this run had open ended while
   * the socket was down. They go once it is offered.
   */
  private *paused(paused: RunPaused): Generator<ApprovalRequested> {
    const ids = (paused.requirements ?? [])
      .map((r) => r.requirement_id)
      .filter((id): id is string => Boolean(id));
    if (ids.length && ids.every((id) => this.offered.has(id))) {
      return;
    }
    for (const id of ids) {
      this.offered.add(id);
    }
    const cut = this.open.has(paused.id ?? "") ? [] : [...this.open];
    this.endLost = false;
    this.pending = new ApprovalRequested(paused, (d) => this.answer(d));
    yield this.pending;
    for (const id of cut) {
      this.open.delete(id);
      this.conn.router.closeStream(id);
    }
  }

  /** After a drop: whether the run is still going in igni (running, or waiting on an approval). */
  private async stillGoing(): Promise<boolean> {
    let states: SessionStates;
    try {
      const reply = await this.conn.ask("list_session_states");
      states = (reply.result ?? {}) as SessionStates;
    } catch (error) {
      if (error instanceof RunInterrupted) {
        // The socket dropped again under the question: the next resume asks again.
        return true;
      }
      if (!(error instanceof IgniClientError)) {
        throw error;
      }
      throw new RunInterrupted(
        `the connection to ${this.conn.target.describe()} dropped and the run could not be ` +
          `found again (${error.message}); it may have finished`,
      );
    }
    return (states.sessions ?? []).some(
      (s) => s.session_id === this.sessionId && (s.state === "running" || s.state === "waiting"),
    );
  }

  private async startStream(frame: WireMessage): Promise<void> {
    this.conn.router.openStream(frame.id ?? "", this.queue, this.sessionId);
    this.open.add(frame.id ?? "");
    await this.conn.send(frame);
  }

  private async answer(decisions: HitlDecision[]): Promise<void> {
    access.checkAnswer(
      this.conn.target.standing,
      decisions.map((d) => d.choice ?? "once"),
    );
    const requestId = this.conn.router.newId("hitl");
    this.answers.add(requestId);
    await this.startStream({
      type: "hitl_response_batch",
      id: requestId,
      session_id: this.sessionId,
      decisions,
    });
  }
}

/** How to answer a pause seen outside a run of this client's (Session.events()). */
export function answerElsewhere(
  conn: Connection,
  sessionId: string,
): (decisions: HitlDecision[]) => Promise<void> {
  return async (decisions) => {
    access.checkAnswer(
      conn.target.standing,
      decisions.map((d) => d.choice ?? "once"),
    );
    await conn.send({
      type: "hitl_response_batch",
      id: conn.router.newId("hitl"),
      session_id: sessionId,
      decisions,
    });
  };
}
