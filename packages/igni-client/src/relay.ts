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
import type { RunItem } from "./runs.js";
import type { Session, Sessions } from "./sessions.js";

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
  | { type: "open_thread"; session_id: string };

export interface RelayOptions {
  /** Lists and opens the person's other threads (`IgniClient.sessions`). Left out, the
   *  page has the one thread it was given. */
  sessions?: Sessions;
  /** Whether the person on the page may answer these tool calls. Left out: never. */
  mayApprove?: (requirements: Requirement[]) => boolean | Promise<boolean>;
  /** Whether the person on the page may switch the session to `mode` (igni's policy still decides).
   *  Left out: never; the page may still read the mode (`get_mode`). */
  mayChangeMode?: (mode: string) => boolean | Promise<boolean>;
}

/** The command was refused, with the sentence to show. */
export class RelayRefused extends Error {}

/** One page's chat with one igni session at a time. */
export class ChatRelay {
  private readonly waiting = new Map<string, ApprovalRequested>();

  constructor(
    private session: Session,
    private readonly sink: RelaySink,
    private readonly options: RelayOptions = {},
  ) {}

  /** The session the page is in now. */
  get current(): Session {
    return this.session;
  }

  /** Carry out one command from the page; resolves with what the page reads back. */
  async apply(command: RelayCommand): Promise<unknown> {
    switch (command.type) {
      case "send":
        this.follow(this.session.send(mentioned(command.text, command.attachments ?? [])));
        return { ok: true };
      case "retry":
        this.follow(this.session.send(command.text, { force: true }));
        return { ok: true };
      case "approve":
        return this.approve(command.run_id, command.decisions);
      case "cancel":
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
    }
  }

  /** Every item of a run, to the page: events as igni sent them, an approval as its
   *  `run_paused`, one withdrawn as the `requirement_resolved` of each call, a refused
   *  edit as an `error` with the `edit_refused` code (the approval waits again). */
  private follow(run: AsyncGenerator<RunItem>): void {
    void (async () => {
      try {
        for await (const item of run) {
          await this.forward(item);
        }
      } catch (error) {
        await this.sink.send({ type: "run_error", error: error instanceof Error ? error.message : String(error) });
      }
    })();
  }

  private async forward(item: RunItem): Promise<void> {
    if (item instanceof ApprovalRequested) {
      this.waiting.set(item.run_id, item);
      await this.sink.send({ ...item.paused });
      return;
    }
    if (item instanceof EditRefused) {
      // Nothing was answered: the approval waits again, and the page says why.
      this.waiting.set(item.approval.run_id, item.approval);
      await this.sink.send({ type: "error", code: "edit_refused", text: item.reason });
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
    return { ok: true };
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

  private async openThread(sessionId: string): Promise<ChatTurn[]> {
    if (!this.options.sessions) {
      throw new RelayRefused("This chat has one thread.");
    }
    this.session = await this.options.sessions.open(sessionId);
    this.waiting.clear();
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
