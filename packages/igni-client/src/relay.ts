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
import type { RunItem } from "./runs.js";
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

/** One page's chat with one igni session at a time. */
export class ChatRelay {
  private readonly waiting = new Map<string, ApprovalRequested>();
  /** A run's loop held at its approval until the page answers it: the answer opens the stream the run goes on in. */
  private readonly held = new Map<string, () => void>();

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
          const event = item as unknown as { type?: string };
          if (event.type === "requirement_resolved") {
            await this.sink.send({ ...(item as unknown as Record<string, unknown>) });
          }
        }
      } catch {
        // The connection's end ends the watch; the runs say what happened.
      }
    })();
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
        this.release();
        this.follow(this.session.send(mentioned(command.text, command.attachments ?? [])));
        return { ok: true };
      case "retry":
        this.release();
        this.follow(this.session.send(command.text, { force: true }));
        return { ok: true };
      case "approve":
        return this.approve(command.run_id, command.decisions);
      case "cancel":
        this.release();
        return this.session.cancel().result();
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

  /** Every item of a run, to the page: events as igni sent them, an approval as its
   *  `run_paused`, one withdrawn as the `requirement_resolved` of each call, a refused
   *  edit as an `error` with the `edit_refused` code (the approval waits again). */
  private follow(run: AsyncGenerator<RunItem>): void {
    const session = this.session;
    void (async () => {
      try {
        for await (const item of run) {
          // A run of a thread the page has left goes on in igni, unseen: its events are not this thread's.
          if (this.session !== session) continue;
          await this.forward(item);
        }
      } catch (error) {
        if (this.session !== session) return;
        await this.sink.send({ type: "run_error", error: error instanceof Error ? error.message : String(error) });
      }
    })();
  }

  private async forward(item: RunItem): Promise<void> {
    if (item instanceof ApprovalRequested) {
      this.waiting.set(item.run_id, item);
      await this.sink.send({ ...item.paused });
      await this.answered(item.run_id);
      return;
    }
    if (item instanceof EditRefused) {
      // Nothing was answered: the approval waits again, and the page says why.
      this.waiting.set(item.approval.run_id, item.approval);
      await this.sink.send({ type: "error", code: "edit_refused", text: item.reason });
      await this.answered(item.approval.run_id);
      return;
    }
    if (item instanceof ApprovalWithdrawn) {
      for (const id of item.requirementIds) {
        await this.sink.send({ type: "requirement_resolved", requirement_id: id });
      }
      return;
    }
    await this.sink.send({ ...(item as Event) } as Record<string, unknown>);
  }

  private async approve(
    runId: string,
    decisions: RelayDecision[],
  ): Promise<unknown> {
    const request = this.waiting.get(runId);
    if (!request || request.answered) {
      throw new RelayRefused("Nothing of this run is waiting for an answer.");
    }
    if (!this.options.mayApprove || !(await this.options.mayApprove(request.requirements))) {
      throw new RelayRefused("You may not answer these tool calls.");
    }
    await request.decide(
      new Map(decisions.map((d) => [d.requirement_id, new Decision(d.action, d.choice, d.edited_args ?? null)])),
    );
    this.waiting.delete(runId);
    this.held.get(runId)?.();
    this.held.delete(runId);
    return { ok: true };
  }

  /**
   * Hold the run's loop until the page answers: read on before the answer and the
   * run's stream ends at the pause, so what the tool did never reaches the page.
   */
  private answered(runId: string): Promise<void> {
    return new Promise((resolve) => this.held.set(runId, resolve));
  }

  /** Let every held loop go on: a new prompt, a retry, a cancel or another thread ends what was waiting. */
  private release(): void {
    for (const go of this.held.values()) go();
    this.held.clear();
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
    this.release();
    this.session = await this.options.sessions.create();
    this.waiting.clear();
    this.workspace.enter(this.session);
    this.watch();
    return { session_id: this.session.id };
  }

  private async openThread(sessionId: string): Promise<ChatTurn[]> {
    if (!this.options.sessions) {
      throw new RelayRefused("This chat has one thread.");
    }
    this.release();
    this.session = await this.options.sessions.open(sessionId);
    this.waiting.clear();
    this.workspace.enter(this.session);
    this.watch();
    return this.session.history.get();
  }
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
