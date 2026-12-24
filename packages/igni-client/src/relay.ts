// The backend half of an embedded chat: a host app's server holds the igni
// session, passes its run events to the person's page as JSON (over its own
// SSE or WebSocket), and carries out the commands the page sends back. The
// page draws them with `@ignite-ember/chat-react`; it never connects to igni.
//
//   const chat = relay(session, { send: (event) => sse.write(event) }, {
//     sessions: igni.sessions,
//     mayApprove: () => person.mayApproveToolCalls,
//   });
//   app.post("/chat", async (req, res) => res.json(await chat.apply(req.body)));
//
// Who may answer an approval is igni's rule, not the page's: through Fleet a
// connection may; through Local a program may only with an approver token,
// which only igni's window mints (README, "Who may approve"). On top of that,
// the relay answers an approval only when the host says the person may
// (`mayApprove`); left out, it never does — the agent cannot approve its own
// calls through a page that relays its words.

import { ApprovalRequested, ApprovalWithdrawn, EditRefused, Decision, type Scope } from "./approvals.js";
import type { JsonValue } from "./models.generated.js";
import { ModeRefused } from "./errors.js";
import type { Event } from "./events.js";
import type { ChatTurn, Requirement, SessionListEntry } from "./models.generated.js";
import { RelayRefused } from "./relayRefused.js";
import { RelayWorkspace, type RelayWorkspaceCommand, type RelayWorkspaceOptions } from "./relayWorkspace.js";
import { RestElsewhere } from "./restElsewhere.js";
import { EDIT_REFUSED, namesAGoneApproval, type RunItem } from "./runs.js";
import type { Session, Sessions } from "./sessions.js";

export { RelayRefused } from "./relayRefused.js";

/** Where the relay puts each event for the page: a JSON-safe object. */
export interface RelaySink {
  send(event: Record<string, unknown>): void | Promise<void>;
}

/** A file the page attached, as `upload` answered it. */
export interface RelayAttachment {
  name: string;
  path: string;
}

/** The page's answer to one tool call; `edited_args` allows an editable call once with changed arguments. */
export interface RelayDecision {
  requirement_id: string;
  action: "confirm" | "reject";
  choice: Scope;
  edited_args?: Record<string, JsonValue> | null;
}

/** What the page may ask the relay to do. */
export type RelayCommand =
  | { type: "send"; text: string; attachments?: RelayAttachment[] }
  | { type: "retry"; text: string }
  | {
      type: "approve";
      run_id: string;
      decisions: RelayDecision[];
    }
  | { type: "cancel" }
  | { type: "upload"; filename: string; content_base64: string }
  | { type: "get_mode" }
  | { type: "set_mode"; mode: string }
  | { type: "list_threads" }
  | { type: "open_thread"; session_id: string }
  | { type: "new_thread" }
  | RelayWorkspaceCommand;

export interface RelayOptions extends RelayWorkspaceOptions {
  /** Lists and opens the person's other threads (`IgniClient.sessions`). Left out, the
   *  page has the one thread it was given. */
  sessions?: Sessions;
  /** Whether the person on the page may answer these tool calls. Left out: never. */
  mayApprove?: (requirements: Requirement[]) => boolean | Promise<boolean>;
  /** Whether the person on the page may switch the session to `mode` (igni's policy still decides).
   *  Left out: never; the page may still read the mode (`get_mode`). */
  mayChangeMode?: (mode: string) => boolean | Promise<boolean>;
}

const NOTHING_WAITS = "Nothing of this run is waiting for an answer.";

/** One page's chat with one igni session at a time. */
export class ChatRelay {
  private readonly waiting = new Map<string, ApprovalRequested>();
  /** A run's loop held at its approval until the page answers it: the answer opens the stream the run goes on in. */
  private readonly held = new Map<string, () => void>();
  /** The runs whose approval this page is answering right now. */
  private readonly answering = new Set<string>();
  /** The calls igni said are answered, by any client. */
  private readonly resolved = new Set<string>();
  /** The request ids this relay's own runs streamed under: a broadcast with one of them was already passed on. */
  private readonly own = new Set<string>();
  /** What igni does for the page outside this relay's own runs, while there is any. */
  private elsewhere: RestElsewhere | null = null;
  /** igni queued a prompt of the page behind a run; it may run it later, once that run ends. */
  private queued = false;
  /** The run the page is waiting on, here or elsewhere; null once it ended. */
  private going: AsyncGenerator<RunItem> | RestElsewhere | null = null;
  /** The session's own broadcasts the page needs beside its runs (see `watch`). */
  private watching: AsyncGenerator<unknown> | null = null;

  /** The page's terminals and the project's files. */
  private readonly workspace: RelayWorkspace;

  constructor(
    private session: Session,
    private readonly sink: RelaySink,
    private readonly options: RelayOptions = {},
  ) {
    this.workspace = new RelayWorkspace(session, (event) => sink.send(event), options);
    this.watch();
  }

  /** Stop following the session; its runs and its terminals go on in igni. */
  close(): void {
    void this.watching?.return(undefined);
    this.watching = null;
    this.workspace.close();
    this.release();
  }

  /**
   * igni says an approval was answered — by this page, with changes or not, or by
   * another client — in `requirement_resolved`, which it broadcasts to the session
   * rather than sending on the run's stream: passed on so the card shows what ran.
   * After somebody else's answer the rest of the run is only in these broadcasts too.
   */
  private watch(): void {
    void this.watching?.return(undefined);
    const session = this.session;
    const events = session.events();
    this.watching = events;
    void (async () => {
      try {
        for await (const item of events) {
          if (this.session !== session) return;
          if (!(item instanceof ApprovalRequested) && item.type === "requirement_resolved") {
            this.noteResolved((item as { requirement_id?: string }).requirement_id ?? "");
            await this.sink.send({ ...item });
          } else {
            await this.readElsewhere(item);
          }
        }
      } catch {
        // The connection's end ends the watch; the runs say what happened.
      }
    })();
  }

  /** One more call is answered; an approval with none left that this page did not answer goes on elsewhere. */
  private noteResolved(requirementId: string): void {
    this.resolved.add(requirementId);
    for (const request of [...this.waiting.values()]) this.leaveIfResolved(request);
  }

  private leaveIfResolved(request: ApprovalRequested): void {
    if (this.answering.has(request.run_id)) return;
    if (!request.requirements.length || !request.requirements.every((r) => this.resolved.has(r.requirement_id ?? ""))) return;
    this.waiting.delete(request.run_id);
    this.followRest();
    this.letGo(request.run_id);
  }

  /** Pass on a broadcast that belongs to the rest of a run answered elsewhere. */
  private async readElsewhere(item: Event | ApprovalRequested): Promise<void> {
    const rest = this.elsewhere;
    const raw = (item instanceof ApprovalRequested ? item.paused : item) as { type?: string; id?: string; code?: string };
    if (!rest || (raw.id && this.own.has(raw.id))) return;
    if (raw.type === "error" && raw.code === EDIT_REFUSED) {
      // This page's edit: the approval waits again. Another client's says nothing about ours.
      if (!rest.asked?.answered) return;
      rest.asked.answered = false;
      this.waiting.set(rest.asked.run_id, rest.asked);
      await this.sink.send({ ...raw });
      return;
    }
    if (raw.type === "error" && namesAGoneApproval(raw)) return;
    if (item instanceof ApprovalRequested && this.waiting.has(item.run_id)) return; // an attach showing it again
    const read = rest.read(item);
    if (read === "over") {
      this.elsewhere = this.next();
      await this.stopped();
    } else if (read === "rest") {
      this.going ??= rest;
      if (item instanceof ApprovalRequested) {
        rest.asked = item;
        this.waiting.set(item.run_id, item);
      } else if (endsRun(raw)) {
        this.elsewhere = this.next();
        this.going = null;
      }
      await this.sink.send({ ...raw });
    }
  }

  /** Somebody else answered: look for the rest of the run, before any prompt queued behind it. */
  private followRest(): void {
    if (!this.elsewhere || this.elsewhere.queued) this.elsewhere = new RestElsewhere();
  }

  /** What to look for once a run ended: the prompts igni queued behind it, if any. */
  private next(): RestElsewhere | null {
    return this.queued ? new RestElsewhere(true) : null;
  }

  /** Say the page's run stopped when igni ended it without a `run_completed` or a `run_error`, as a cancel does. */
  private async stopped(): Promise<void> {
    if (!this.going) return;
    this.going = null;
    await this.sink.send({ type: "run_stopped" });
  }

  /** The session the page is in now. */
  get current(): Session {
    return this.session;
  }

  /** Carry out one command from the page; resolves with what the page reads back. */
  async apply(command: RelayCommand): Promise<unknown> {
    if (RelayWorkspace.takes(command)) {
      return this.workspace.apply(command);
    }
    switch (command.type) {
      case "send":
        this.prompt(this.session.send(mentioned(command.text, command.attachments ?? [])));
        return { ok: true };
      case "retry":
        this.prompt(this.session.send(command.text, { force: true }));
        return { ok: true };
      case "approve":
        return this.approve(command.run_id, command.decisions);
      case "cancel": {
        const cancelled = await this.session.cancel().result();
        // Only now: a refused cancel leaves the approval waiting. How the run ends is still to come.
        this.letAllGo();
        return cancelled;
      }
      case "upload": {
        const stored = await this.session.upload_attachment(command.content_base64, command.filename);
        if (stored.error) {
          throw new RelayRefused(stored.error);
        }
        return { name: command.filename, path: stored.path };
      }
      case "get_mode":
        return this.session.mode.get();
      case "set_mode":
        return this.setMode(command.mode);
      case "list_threads":
        return this.listThreads();
      case "open_thread":
        return this.openThread(command.session_id);
      case "new_thread":
        return this.newThread();
    }
  }

  /** Follow a prompt's run. A prompt withdraws an approval still waiting; one sent while a run
   *  works leaves that run the page's (see `queuedBehind`). */
  private prompt(run: AsyncGenerator<RunItem>): void {
    if (this.waiting.size || !this.going) {
      this.release();
      this.going = run;
    }
    this.follow(run);
  }

  /** igni ended a prompt's stream without an event: it queued the prompt behind the run that works,
   *  which takes it in, or it runs next under no id. The run may be another client's: then its rest is the page's. */
  private queuedBehind(run: AsyncGenerator<RunItem>): void {
    this.queued = true;
    if (this.going === run) this.going = this.elsewhere = new RestElsewhere();
    else this.elsewhere ??= this.next();
  }

  /** Every item of a run, to the page: events as igni sent them, an approval as its
   *  `run_paused`, one withdrawn as the `requirement_resolved` of each call, a refused
   *  edit as an `error` with the `edit_refused` code (the approval waits again). A run
   *  that ends without saying how, as a cancelled one does, ends in `run_stopped`. */
  private follow(run: AsyncGenerator<RunItem>): void {
    const session = this.session;
    let empty = true;
    let ended = false;
    void (async () => {
      try {
        for await (const item of run) {
          empty = false;
          // A run of a thread the page has left goes on in igni, unseen: its events are not this thread's.
          if (this.session !== session) continue;
          const id = (item instanceof ApprovalRequested ? item.paused : (item as { id?: string })).id;
          if (id) this.own.add(id);
          if (!ended) this.going ??= run;
          ended ||= endsRun(item);
          if (ended && this.going === run) {
            this.going = null;
            this.elsewhere = this.next();
          }
          await this.forward(item);
        }
        if (this.session !== session) return;
        if (empty) this.queuedBehind(run);
        else if (this.going === run && (!this.elsewhere || this.elsewhere.queued)) {
          this.elsewhere = this.next();
          await this.stopped();
        }
      } catch (error) {
        if (this.session !== session) return;
        if (this.going === run) this.going = null;
        await this.sink.send({ type: "run_error", error: error instanceof Error ? error.message : String(error) });
      }
    })();
  }

  private async forward(item: RunItem): Promise<void> {
    if (item instanceof ApprovalRequested) {
      await this.ask(item, { ...item.paused });
      return;
    }
    if (item instanceof EditRefused) {
      // Nothing was answered: the approval waits again, and the page says why.
      await this.ask(item.approval, { type: "error", code: EDIT_REFUSED, text: item.reason });
      return;
    }
    if (item instanceof ApprovalWithdrawn) {
      // Somebody else answered first, or cancelled: what comes next is not on this run's streams.
      this.followRest();
      for (const id of item.requirementIds) {
        await this.sink.send({ type: "requirement_resolved", requirement_id: id });
      }
      return;
    }
    await this.sink.send({ ...(item as Event) } as Record<string, unknown>);
  }

  /**
   * Show the page an approval, and hold the run's loop until it is answered: read on
   * before the answer and the run's stream ends at the pause, so what the tool did
   * never reaches the page. Held before the page is told, which may answer at once.
   */
  private async ask(request: ApprovalRequested, event: Record<string, unknown>): Promise<void> {
    this.waiting.set(request.run_id, request);
    const answered = new Promise<void>((resolve) => this.held.set(request.run_id, resolve));
    this.leaveIfResolved(request);
    await this.sink.send(event);
    await answered;
  }

  private async approve(
    runId: string,
    decisions: RelayDecision[],
  ): Promise<unknown> {
    const request = this.waiting.get(runId);
    if (!request || request.answered) {
      throw new RelayRefused(NOTHING_WAITS);
    }
    if (!this.options.mayApprove || !(await this.options.mayApprove(request.requirements))) {
      throw new RelayRefused("You may not answer these tool calls.");
    }
    if (this.waiting.get(runId) !== request) {
      throw new RelayRefused(NOTHING_WAITS); // answered by another client meanwhile
    }
    this.answering.add(runId);
    try {
      await request.decide(
        new Map(decisions.map((d) => [d.requirement_id, new Decision(d.action, d.choice, d.edited_args ?? null)])),
      );
    } catch (error) {
      this.answering.delete(runId);
      this.leaveIfResolved(request);
      throw error;
    }
    this.answering.delete(runId);
    this.waiting.delete(runId);
    this.letGo(runId);
    return { ok: true };
  }

  /** Let the loop held at this run's approval go on. */
  private letGo(runId: string): void {
    this.held.get(runId)?.();
    this.held.delete(runId);
  }

  /** Let every held loop go on, with nothing left to answer. */
  private letAllGo(): void {
    for (const go of this.held.values()) go();
    this.held.clear();
    this.waiting.clear();
  }

  /** A new prompt, a retry or another thread ends what was waiting, and the run it belonged to. */
  private release(): void {
    this.letAllGo();
    this.elsewhere = null;
  }

  /** Move the page to another session; one that could not be opened leaves the page where it was. */
  private enter(session: Session): void {
    this.session = session;
    this.workspace.enter(session);
    this.release();
    this.queued = false;
    this.going = null;
    this.resolved.clear();
    this.own.clear();
    this.watch();
  }

  /** Switch the session's permission mode; a mode the policy refuses is said in igni's words. */
  private async setMode(mode: string): Promise<unknown> {
    if (!this.options.mayChangeMode || !(await this.options.mayChangeMode(mode))) {
      throw new RelayRefused("You may not change the permission mode.");
    }
    try {
      const state = await this.session.mode.set(mode);
      await this.sink.send({ type: "push_notification", channel: "permission_mode_changed", payload: { mode: state.mode } });
      return state;
    } catch (error) {
      if (error instanceof ModeRefused) throw new RelayRefused(error.detail);
      throw error;
    }
  }

  private async listThreads(): Promise<SessionListEntry[]> {
    if (!this.options.sessions) {
      throw new RelayRefused("This chat has one thread.");
    }
    return this.options.sessions.list();
  }

  /** Start a new thread for the page: a session of its own, empty. */
  private async newThread(): Promise<{ session_id: string }> {
    if (!this.options.sessions) {
      throw new RelayRefused("This chat has one thread.");
    }
    this.enter(await this.options.sessions.create());
    return { session_id: this.session.id };
  }

  private async openThread(sessionId: string): Promise<ChatTurn[]> {
    if (!this.options.sessions) {
      throw new RelayRefused("This chat has one thread.");
    }
    const session = await this.options.sessions.open(sessionId);
    const turns = await session.history.get();
    this.enter(session);
    return turns;
  }
}

/** Whether an event is a run's last word; a sub-agent's `run_completed` is not. */
function endsRun(event: unknown): boolean {
  const { type, parent_run_id } = event as { type?: string; parent_run_id?: string };
  return type === "run_error" || (type === "run_completed" && !parent_run_id);
}

/** The prompt, with each attached file mentioned as igni reads one (`@path`). */
function mentioned(text: string, attachments: RelayAttachment[]): string {
  if (!attachments.length) {
    return text;
  }
  return [text, ...attachments.map((a) => `@${a.path}`)].filter(Boolean).join(" ");
}

/** Relay `session`'s runs to `sink` and carry out the page's commands. */
export function relay(session: Session, sink: RelaySink, options: RelayOptions = {}): ChatRelay {
  return new ChatRelay(session, sink, options);
}
