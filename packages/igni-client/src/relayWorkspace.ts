// The workspace half of a relayed chat: the page's terminals, the project's
// files, and whether either is open here.
//
// igni decides both: in a cloud VM by the VM's profile, for every client. The
// relay adds two things only a host can know or do. The host may narrow it per
// person (`mayUseTerminal`, `mayReadFiles`), and must say yes itself where igni
// has no profile to go by (an igni outside a cloud VM): a page never gets a
// shell on the host's own machine because nobody thought of it.
//
// igni addresses a terminal's output to a connection, and a host's one
// connection serves many people's pages: a page is sent the output of the
// terminals it opened or attached itself, and of no other.

import { reaches } from "./access.js";
import type { AsyncQueue } from "./asyncQueue.js";
import { AccessRefused, RpcError, RunInterrupted, UnknownMethod } from "./errors.js";
import type {
  FileCompletion,
  ReadFileBytesResult,
  ReadFileResult,
  TerminalAck,
  TerminalAttached,
  TerminalList,
  TerminalOpened,
  WorkspaceAccessAnswer,
} from "./models.generated.js";
import { RelayRefused } from "./relayRefused.js";
import { Interruption, Resumption, Suspension, type StreamItem } from "./routing.js";
import type { Session } from "./sessions.js";
import type { WireMessage } from "./wire.js";

/** What the page may ask of the workspace. */
export type RelayWorkspaceCommand =
  | { type: "get_workspace_access" }
  | { type: "terminal_open"; cols: number; rows: number }
  | { type: "terminal_list" }
  | { type: "terminal_attach"; terminal_id: string }
  | { type: "terminal_input"; terminal_id: string; data: string }
  | { type: "terminal_resize"; terminal_id: string; cols: number; rows: number }
  | { type: "terminal_close"; terminal_id: string }
  | { type: "list_files" }
  | { type: "read_file"; path: string }
  | { type: "read_file_bytes"; path: string };

export interface RelayWorkspaceOptions {
  /** Whether the person on the page may use a terminal. Left out: as igni says in a
   *  cloud VM, never elsewhere. `true` never opens what igni keeps shut. */
  mayUseTerminal?: () => boolean | Promise<boolean>;
  /** Whether the person on the page may browse and open the project's files. Left out:
   *  as igni says in a cloud VM, never elsewhere. */
  mayReadFiles?: () => boolean | Promise<boolean>;
}

/** What is open to the page. */
export interface RelayWorkspaceAccess {
  terminal: boolean;
  files: boolean;
}

/** The calls after which a terminal's output is the page's. */
type WatchMethod = "terminal_open" | "terminal_attach";

/** Sends one event to the page. */
type Send = (event: Record<string, unknown>) => void | Promise<void>;

/** The most files one `list_files` answers; `total` says how many there are. */
const FILES_LISTED = 4000;

/** Output held for a terminal whose `terminal_open` has not answered yet. */
const HELD_OUTPUT = 256;

const TERMINAL_CHANNELS: ReadonlySet<string> = new Set(["terminal_output", "terminal_exited"]);
const WORKSPACE_CHANNELS: ReadonlySet<string> = new Set(["files_changed", "workspace_access_changed"]);

/** One page's terminals and files, in the session the page is in. */
export class RelayWorkspace {
  /** The terminals this page opened or attached in its session. */
  private readonly watched = new Set<string>();
  /** The calls for a terminal igni has not answered yet, by request id. */
  private readonly asked = new Map<string, WatchMethod>();
  private held: WireMessage[] = [];
  private access: Promise<WorkspaceAccessAnswer> | null = null;
  /** Stops listening to igni; `null` until the page first asks for the workspace. */
  private stop: (() => void) | null = null;
  private closed = false;
  /** The page asked for the workspace before: only then is it told of a change of thread. */
  private used = false;

  constructor(
    private session: Session,
    private readonly send: Send,
    private readonly options: RelayWorkspaceOptions,
  ) {}

  /** The page went to another thread: the terminals of the one it left are no longer its own. */
  enter(session: Session): void {
    this.session = session;
    this.forget();
    this.access = null;
    if (this.used) void this.tell({ type: "workspace_entered", session_id: session.id });
  }

  /** Send the page an event nothing waits for; a page that is gone is told by its own stream. */
  private async tell(event: Record<string, unknown>): Promise<void> {
    try {
      await this.send(event);
    } catch {
      // The page reads everything again when it is back.
    }
  }

  /** Stop listening; the shells stay with their chat. */
  close(): void {
    this.closed = true;
    this.stop?.();
    this.stop = null;
    this.forget();
  }

  static takes(command: { type: string }): command is RelayWorkspaceCommand {
    return COMMANDS.has(command.type);
  }

  /** Carry out one command from the page. */
  async apply(command: RelayWorkspaceCommand): Promise<unknown> {
    this.used = true;
    this.listen();
    try {
      return await this.carryOut(command);
    } catch (error) {
      throw refusalOf(error);
    }
  }

  private async carryOut(command: RelayWorkspaceCommand): Promise<unknown> {
    if (command.type === "get_workspace_access") {
      return { terminal: await this.opens("terminal"), files: await this.opens("files") };
    }
    const { session } = this;
    const { terminal } = session;
    // Closing one is always allowed: it only takes away.
    if (command.type === "terminal_close") {
      return terminal.close(command.terminal_id);
    }
    const part = command.type.startsWith("terminal_") ? "terminal" : "files";
    if (!(await this.opens(part))) {
      throw new RelayRefused("Not available here.", "refused");
    }
    if (part === "terminal" && this.session !== session) {
      // Asked in the thread the page has left meanwhile: no shell of it, and none in the new one.
      throw new RelayRefused("The chat is in another thread now.", "not_found");
    }
    switch (command.type) {
      case "terminal_open":
        return this.watch<TerminalOpened>("terminal_open", { cols: command.cols, rows: command.rows });
      case "terminal_attach":
        this.watched.delete(command.terminal_id);
        return this.watch<TerminalAttached>("terminal_attach", { terminal_id: command.terminal_id });
      case "terminal_list":
        return terminal.list() as Promise<TerminalList>;
      case "terminal_input":
        return terminal.input(command.data, command.terminal_id) as Promise<TerminalAck>;
      case "terminal_resize":
        return terminal.resize(command.cols, command.rows, command.terminal_id) as Promise<TerminalAck>;
      case "list_files":
        return this.session.files.complete(FILES_LISTED, "") as Promise<FileCompletion>;
      case "read_file":
        return read(await this.session.files.read(inProject(command.path)));
      case "read_file_bytes":
        return read(await this.session.files.read_bytes(inProject(command.path)));
    }
  }

  /** Whether igni and the host both open `part` to this page. */
  private async opens(part: keyof RelayWorkspaceAccess): Promise<boolean> {
    const may = part === "terminal" ? this.options.mayUseTerminal : this.options.mayReadFiles;
    const allowed = may ? await may() : null;
    if (allowed === false) {
      return false;
    }
    const access = await this.said();
    return access[part] && (allowed === true || access.vm);
  }

  /** igni's own answer, read once until it says it changed. */
  private said(): Promise<WorkspaceAccessAnswer> {
    if (this.access === null) {
      const asked = this.session.workspace.access().catch((error: unknown) => {
        if (error instanceof UnknownMethod) {
          // An igni older than profiles that open these: the host says, and only igni's window has a terminal.
          return { terminal: reaches("window", this.session.caller.conn.target.standing), files: true, vm: false };
        }
        if (this.access === asked) {
          this.access = null;
        }
        throw error;
      });
      this.access = asked;
    }
    return this.access;
  }

  /**
   * Open or attach a terminal and pass on its output from igni's answer on: what
   * came before the answer to an attach is in its `scrollback`; what a new shell
   * printed before its answer is held until the answer names it.
   */
  private async watch<R>(method: WatchMethod, args: Record<string, unknown>): Promise<R> {
    const { caller } = this.session;
    const id = caller.newId("terminal");
    this.asked.set(id, method);
    try {
      return await caller.rpc<R>(method, args, id);
    } catch (error) {
      this.asked.delete(id);
      this.drop();
      throw error;
    }
  }

  private forget(): void {
    this.watched.clear();
    this.asked.clear();
    this.held = [];
  }

  private listen(): void {
    if (this.stop || this.closed) {
      return;
    }
    const { router } = this.session.caller.conn;
    const streamId = router.newId("relay-workspace");
    // One queue: igni's messages as a listener, the socket's drops as a stream.
    const queue = router.listen();
    const items = queue as unknown as AsyncQueue<StreamItem | null>;
    router.openStream(streamId, items as AsyncQueue<StreamItem>);
    this.stop = () => {
      router.closeStream(streamId);
      router.unlisten(queue);
      items.put(null);
    };
    void (async () => {
      for (;;) {
        const item = await items.get();
        if (item === null) return;
        try {
          if (!(await this.took(item))) {
            // The host may connect again: the page's next command listens again.
            this.stop?.();
            this.stop = null;
            return;
          }
        } catch {
          // The page's own stream failed: it says so itself, and reads everything again when it is back.
        }
      }
    })();
  }

  /** Take one item from igni; `false` once the connection is gone for good. */
  private async took(item: StreamItem): Promise<boolean> {
    if (item instanceof Suspension) {
      await this.connected(false);
      return true;
    }
    if (item instanceof Resumption) {
      await this.connected(true);
      return true;
    }
    if (item instanceof Interruption) {
      // igni moved to another VM: the connection is open, and what runs there is asked again.
      const moved = item.error instanceof RunInterrupted;
      await this.connected(moved);
      return moved;
    }
    if (item.type === "rpc_response") {
      await this.answered(item);
      return true;
    }
    if (item.type !== "push_notification") {
      return true;
    }
    const channel = String(item.channel);
    if (channel === "workspace_access_changed") {
      this.access = null;
    }
    if (TERMINAL_CHANNELS.has(channel)) {
      await this.printed(item);
    } else if (WORKSPACE_CHANNELS.has(channel)) {
      await this.send({ ...item });
    }
    return true;
  }

  /** The connection to igni came back or went: its terminals are to be attached again. */
  private async connected(connected: boolean): Promise<void> {
    this.forget();
    this.access = null;
    await this.send({ type: "workspace_connection", connected });
  }

  /** igni answered a `terminal_open` or `terminal_attach` of this page: its output is the page's from here. */
  private async answered(answer: WireMessage): Promise<void> {
    const method = answer.id ? this.asked.get(answer.id) : undefined;
    const opened = (answer.result as { terminal_id?: string } | null | undefined)?.terminal_id;
    if (!answer.id || !method || !opened) {
      return;
    }
    this.asked.delete(answer.id);
    this.watched.add(opened);
    const held = this.held.filter((item) => terminalOf(item) === opened);
    this.held = this.held.filter((item) => terminalOf(item) !== opened);
    this.drop();
    if (method === "terminal_open") {
      for (const item of held) {
        await this.printed(item);
      }
    }
  }

  /** Whether a shell is being opened whose id the page does not know yet. */
  private get opening(): boolean {
    return [...this.asked.values()].includes("terminal_open");
  }

  /** Let go of what was held once no shell is being opened: it was another page's. */
  private drop(): void {
    if (!this.opening) {
      this.held = [];
    }
  }

  private async printed(item: WireMessage): Promise<void> {
    const id = terminalOf(item);
    if (!this.watched.has(id)) {
      if (this.opening && this.held.length < HELD_OUTPUT) {
        this.held.push(item);
      }
      return;
    }
    if (item.channel === "terminal_exited") {
      this.watched.delete(id);
    }
    await this.send({ ...item });
  }
}

const COMMANDS: ReadonlySet<string> = new Set<RelayWorkspaceCommand["type"]>([
  "get_workspace_access",
  "terminal_open",
  "terminal_list",
  "terminal_attach",
  "terminal_input",
  "terminal_resize",
  "terminal_close",
  "list_files",
  "read_file",
  "read_file_bytes",
]);

/** The terminal a push is about. */
function terminalOf(push: WireMessage): string {
  return String((push.payload as { terminal_id?: string } | undefined)?.terminal_id ?? "");
}

/** A path as `list_files` gives it. igni also reads its own data folder, credentials and all: no page gets there. */
function inProject(path: unknown): string {
  if (typeof path !== "string" || /^([~/\\]|[a-z]:)/i.test(path) || path.split(/[\\/]/).includes("..")) {
    throw new RelayRefused("Only the project's files can be opened here.", "refused");
  }
  return path;
}

/** A read igni answered with why it could not is a refusal, in its words. */
function read<R extends ReadFileResult | ReadFileBytesResult>(answer: R): R {
  if (answer.error) {
    throw new RelayRefused(answer.error, "failed");
  }
  return answer;
}

/** igni's refusal as the page reads it: the sentence and the code, without the method's name. */
function refusalOf(error: unknown): unknown {
  if (!(error instanceof RpcError)) {
    return error;
  }
  const code = error.code ?? (error instanceof AccessRefused ? "forbidden" : null);
  return new RelayRefused(error.detail.replace(/^[a-z_]+: /, ""), code);
}
