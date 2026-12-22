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
import { ApprovalRequested, ApprovalWithdrawn, EditRefused } from "./approvals.js";
import { AsyncQueue } from "./asyncQueue.js";
import type { Connection } from "./connection.js";
import { IgniClientError, NotAllowed, RunInterrupted } from "./errors.js";
import type { Event } from "./events.js";
import type { HitlDecision, RunPaused, SessionStates } from "./models.generated.js";
import { Interruption, Resumption, Suspension } from "./routing.js";
import type { StreamItem } from "./routing.js";
import type { WireMessage } from "./wire.js";

export type RunItem = Event | ApprovalRequested | ApprovalWithdrawn | EditRefused;

/** The `code` of igni's `error` refusing an answer to an approval no longer waiting. */
export const UNKNOWN_REQUIREMENT = "unknown_requirement";
/** The `error` code igni answers when it refuses an answer's edited arguments. */
export const EDIT_REFUSED = "edit_refused";
/** How an igni that sends no code words the same refusal. */
const UNKNOWN_REQUIREMENT_TEXT = "Unknown requirement:";
/** Why an answer was not sent: igni had said the approval stopped waiting. */
const NOT_SENT =
  "the approval stopped waiting before it was answered (its run was cancelled, " +
  "or another client answered it); nothing was sent";

/** Whether igni's `error` refuses an answer because its approval no longer waits. */
export function namesAGoneApproval(error: { code?: unknown; text?: unknown }): boolean {
  const code = String(error.code ?? "");
  if (code) {
    return code === UNKNOWN_REQUIREMENT;
  }
  return String(error.text ?? "").startsWith(UNKNOWN_REQUIREMENT_TEXT);
}

/** Follows one run across the streams it opens: the prompt's, and each approval's. */
export class Run {
  private readonly queue = new AsyncQueue<StreamItem>();
  private readonly open = new Set<string>();
  /** The streams opened by answering an approval, with the calls each answered. */
  private readonly answers = new Map<string, string[]>();
  private pending: ApprovalRequested | null = null;
  // Every tool call offered for approval: an attach showing one again is no new pause.
  private readonly offered = new Set<string>();
  // A resume found the session idle: a stream still open once the queue is read lost its end.
  private endLost = false;
  /** The calls igni said stopped waiting before this run answered them. */
  private readonly withdrawn = new Set<string>();
  /** Answers not sent because their approval had stopped waiting. */
  private readonly unsent: ApprovalWithdrawn[] = [];
  /** Every message igni broadcasts while the run is followed. */
  private listener: AsyncQueue<WireMessage> | null = null;

  constructor(
    private readonly conn: Connection,
    private readonly sessionId: string,
  ) {}

  async *stream(frame: WireMessage): AsyncGenerator<RunItem> {
    this.listener = this.conn.router.listen();
    try {
      await this.startStream(frame);
      // An answer not sent is said even after the last stream ended.
      while (this.open.size || this.unsent.length) {
        const notice = this.unsent.shift();
        if (notice) {
          yield notice;
          continue;
        }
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
          const error = item as { code?: unknown; text?: unknown };
          if (namesAGoneApproval(error)) {
            yield new ApprovalWithdrawn(this.answers.get(item.id) ?? [], String(error.text ?? ""));
            continue;
          }
          if (error.code === EDIT_REFUSED && this.pending) {
            // Nothing was answered: the same approval waits for another answer.
            this.answers.delete(item.id);
            this.pending.answered = false;
            yield new EditRefused(this.pending, String(error.text ?? ""));
            continue;
          }
          throw new NotAllowed(String(error.text ?? "") || "igni refused the approval");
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
      if (this.listener) {
        this.conn.router.unlisten(this.listener);
      }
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
    this.noteWithdrawals();
    if (ids.length && ids.every((id) => this.withdrawn.has(id))) {
      return; // igni already said none of it waits any more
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

  /**
   * Note each approval of this session igni has said stopped waiting, so far:
   * igni broadcasts `requirement_resolved` when any client answers one, and when
   * a cancel or a new message withdraws it. This run's own answers are not withdrawals.
   */
  private noteWithdrawals(): void {
    const listener = this.listener;
    while (listener && !listener.empty) {
      const event = listener.takeNow();
      if (!event || event.type !== "requirement_resolved") {
        continue;
      }
      const session = event.session_id ?? "";
      if (session && session !== this.sessionId) {
        continue;
      }
      const id = String((event as { requirement_id?: unknown }).requirement_id ?? "");
      if ([...this.answers.values()].some((ids) => ids.includes(id))) {
        continue;
      }
      this.withdrawn.add(id);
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
    const ids = decisions.map((d) => d.requirement_id ?? "");
    this.noteWithdrawals();
    if (ids.length && ids.every((id) => this.withdrawn.has(id))) {
      // Nothing to answer: the loop says so, and goes on with what is left.
      this.unsent.push(new ApprovalWithdrawn(ids, NOT_SENT));
      return;
    }
    access.checkAnswer(
      this.conn.target.standing,
      decisions.map((d) => d.choice ?? "once"),
    );
    const requestId = this.conn.router.newId("hitl");
    this.answers.set(requestId, ids);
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
