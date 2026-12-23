/**
 * One terminal tab over the host's transport, without React or xterm: when to
 * open a shell or reattach to the one it has, what to do with its output, and
 * what a dropped connection or a shell that ended means for the screen.
 *
 * A shell is the chat's, not the page's: igni keeps it running while the
 * connection is down or the page is gone. When the connection comes back the
 * tab reattaches to the same shell and redraws what it printed meanwhile; only
 * when igni no longer has it does the tab open a new one, and say so in a dim
 * line. A shell that ends by itself stays ended until the person asks for
 * another. A refusal is shown once and not retried.
 *
 * Copied from igni-app's terminal, with the input sent in order.
 */

import type { TerminalLabels } from "./labels.js";
import { TerminalInput } from "./terminalInput.js";
import type { TerminalEvent } from "./terminalWire.js";
import type { TerminalInfo, TerminalTransport } from "./transport.js";

/** What the pane shows besides the shell's own text. */
export type TerminalPhase =
  | { kind: "idle" }
  | { kind: "opening" }
  | { kind: "open"; id: string; shell: string; cwd: string }
  | { kind: "exited"; exitCode: number | null }
  /** `final`: igni said there is no terminal here, so the next connection does not ask again. */
  | { kind: "failed"; message: string; final: boolean; code: string | null };

/** Where the session draws: xterm in the pane, a fake in tests. */
export interface TerminalScreen {
  /** The shell's output, as it came. */
  write(text: string): void;
  /** Clear the screen and draw what the shell printed before; nothing in it is answered. */
  replay(text: string): void;
  /** The terminal's size now, in cells. */
  size(): { cols: number; rows: number };
}

/** Codes that mean "no terminal here": not worth asking again on the next connection. */
const FINAL_CODES = new Set(["refused", "unavailable", "unknown_method"]);

/** Codes that mean igni no longer has the shell the tab names. */
const GONE_CODES = new Set(["not_found", "unknown_method"]);

/** The most events kept for a terminal whose open has not answered yet. */
const EARLY_EVENTS = 256;

/** A line the tab writes itself, dimmed so it reads as not the shell's. */
export function dimLine(text: string): string {
  return `\r\n\x1b[2m${text}\x1b[0m\r\n`;
}

/** The error's sentence, without the method name igni puts before it. */
function errorMessage(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).replace(/^terminal_(open|attach):\s*/, "");
}

function errorCode(e: unknown): string | null {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
}

/** The words a session writes into the screen. */
export type TerminalLines = Pick<TerminalLabels, "exitedLine" | "replacedLine">;

export class TerminalSession {
  private phase: TerminalPhase = { kind: "idle" };
  /** Bumped by every open, reattach and drop, so an answer the session has moved past is known as stale. */
  private epoch = 0;
  /** Whether a shell was ever drawn here: one opened after igni lost it is announced. */
  private hadShell = false;
  /** The shell this tab is for, kept across a dropped connection. */
  private id: string | null;
  private online = false;
  /** Output that arrived before the open or the reattach answered. */
  private early: TerminalEvent[] = [];
  private keyboard: TerminalInput | null = null;
  private released = false;

  constructor(
    private readonly calls: TerminalTransport,
    private readonly screen: TerminalScreen,
    private readonly onPhase: (phase: TerminalPhase) => void,
    private readonly lines: TerminalLines,
    /** A shell of the chat igni is already running, for this tab to reattach to. */
    adopted?: TerminalInfo,
  ) {
    this.id = adopted?.id ?? null;
  }

  /** Whether a shell was ever opened here. */
  get everOpened(): boolean {
    return this.hadShell;
  }

  /** The shell this tab is for, open or waiting to be reattached. */
  get knownId(): string | null {
    return this.id;
  }

  get current(): TerminalPhase {
    return this.phase;
  }

  /** The connection came up, or came back. */
  connected(): void {
    this.online = true;
    // Already asking: its answer comes over the way that is up now.
    if (this.phase.kind === "opening") return;
    if (this.phase.kind === "exited" || (this.phase.kind === "failed" && this.phase.final)) return;
    this.start(this.hadShell);
  }

  /** The connection dropped; igni keeps the shell for the next one. */
  disconnected(): void {
    this.online = false;
    const waits = this.phase.kind === "failed" && !this.phase.final;
    if (this.phase.kind === "open" || this.phase.kind === "opening" || waits) {
      this.epoch += 1;
      this.early = [];
      this.set({ kind: "idle" });
    }
  }

  /** Go on after a shell ended or could not be reached: the same one if igni may still have it, or a new one. */
  restart(): void {
    if (!this.online || this.phase.kind === "open" || this.phase.kind === "opening") return;
    this.start(false);
  }

  /** What was typed. Enter on an ended shell starts a new one. */
  input(data: string): void {
    if (this.phase.kind === "open") this.keyboard?.type(data);
    else if (this.phase.kind === "exited" && data === "\r") this.restart();
  }

  /** The screen is now `cols` × `rows` cells. */
  resize(cols: number, rows: number): void {
    if (this.phase.kind !== "open") return;
    void this.calls.resize(this.phase.id, cols, rows).catch(() => undefined);
  }

  /** A push for some terminal; one that is not this tab's is ignored. */
  event(ev: TerminalEvent): void {
    if (this.phase.kind === "opening") {
      if (this.early.length < EARLY_EVENTS) this.early.push(ev);
      return;
    }
    if (this.phase.kind !== "open" || ev.id !== this.phase.id) return;
    if (ev.channel === "terminal_output") {
      this.screen.write(ev.data);
      return;
    }
    this.ended(ev.exitCode);
  }

  /** The tab was closed: end the shell. */
  dispose(): void {
    this.release();
    if (this.id) void this.calls.close(this.id).catch(() => undefined);
  }

  /** The screen is going: stop drawing, and leave the shell running for the chat. */
  release(): void {
    this.released = true;
    this.epoch += 1;
  }

  private start(replaced: boolean): void {
    if (this.id) void this.reattach(this.id);
    else void this.open(replaced);
  }

  private ended(exitCode: number | null): void {
    this.id = null;
    this.screen.write(dimLine(this.lines.exitedLine(exitCode)));
    this.set({ kind: "exited", exitCode });
  }

  private async reattach(id: string): Promise<void> {
    const epoch = ++this.epoch;
    this.early = [];
    this.set({ kind: "opening" });
    try {
      const attached = await this.calls.attach(id);
      if (epoch !== this.epoch) return;
      this.screen.replay(attached.scrollback);
      this.opened({ ...attached, id });
      // The shell still has the size of the screen that showed it last.
      const { cols, rows } = this.screen.size();
      this.resize(cols, rows);
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (GONE_CODES.has(errorCode(e) ?? "")) {
        // igni restarted, or the shell ended while nobody watched.
        if (this.hadShell) {
          this.id = null;
          void this.open(true);
        } else {
          this.ended(null);
        }
        return;
      }
      this.fail(e);
    }
  }

  private async open(replaced: boolean): Promise<void> {
    const epoch = ++this.epoch;
    this.early = [];
    this.set({ kind: "opening" });
    const { cols, rows } = this.screen.size();
    try {
      const opened = await this.calls.open(cols, rows);
      if (epoch !== this.epoch) {
        // The connection dropped or the tab closed meanwhile: a shell igni did start is not left running.
        if (opened.id) void this.calls.close(opened.id).catch(() => undefined);
        return;
      }
      if (!opened.id) throw new Error("igni started no terminal");
      if (replaced) this.screen.write(dimLine(this.lines.replacedLine));
      this.opened(opened);
      // The screen may have moved while the shell was opening.
      const now = this.screen.size();
      if (now.cols !== cols || now.rows !== rows) this.resize(now.cols, now.rows);
    } catch (e) {
      if (epoch === this.epoch) this.fail(e);
    }
  }

  private fail(e: unknown): void {
    const code = errorCode(e);
    this.set({ kind: "failed", message: errorMessage(e), final: FINAL_CODES.has(code ?? ""), code });
  }

  private opened({ id, shell, cwd }: TerminalInfo): void {
    this.id = id;
    this.hadShell = true;
    const keyboard: TerminalInput = new TerminalInput(
      (data) => this.calls.input(id, data),
      // The keys did not arrive: ask for the shell again, which says what is wrong.
      () => {
        if (this.keyboard === keyboard && this.phase.kind === "open") void this.reattach(id);
      },
    );
    this.keyboard = keyboard;
    this.set({ kind: "open", id, shell, cwd });
    const early = this.early;
    this.early = [];
    for (const ev of early) this.event(ev);
  }

  private set(phase: TerminalPhase): void {
    this.phase = phase;
    if (!this.released) this.onPhase(phase);
  }
}
