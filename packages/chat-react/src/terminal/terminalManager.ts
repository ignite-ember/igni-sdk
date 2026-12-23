/**
 * One chat's terminals, as tabs, for as long as the screen that shows them.
 *
 * Every shell keeps running while another tab, or another view of the panel,
 * is shown, and its xterm keeps taking output into its buffer. Each tab's
 * xterm draws into an element of its own, which the pane holds while the tab
 * is the one shown. The shells are igni's: a page that just came lists them
 * and reattaches, redrawing what each printed. A shell ends when its tab is
 * closed or when it exits by itself; the page going ends none of them.
 *
 * Copied from igni-app's terminal.
 */

import type { FitAddon } from "@xterm/addon-fit";
import type { ILinkHandler, Terminal } from "@xterm/xterm";

import { readWorkspaceEvent, type WorkspaceEvent } from "../screens/workspace.js";
import type { TerminalLabels } from "./labels.js";
import { TerminalKeys, type TerminalKey } from "./terminalKeys.js";
import { TerminalSession, type TerminalPhase } from "./terminalSession.js";
import { readTerminalEvent } from "./terminalWire.js";
import type { TerminalInfo, TerminalTransport } from "./transport.js";
import type { Xterm } from "./xterm.js";
import type { XtermLook } from "./xtermTheme.js";

/** How long a refused new tab's message stays up. */
export const NOTICE_MS = 4000;

/** One tab as the pane draws it. */
export interface TerminalTabView {
  key: number;
  label: string;
  phase: TerminalPhase;
}

/** What the pane draws. */
export interface TerminalsSnapshot {
  tabs: readonly TerminalTabView[];
  activeKey: number | null;
  /** A passing message: a new tab igni refused (the eight a chat may have). */
  notice: string | null;
  /** Whether the way to igni is up. */
  online: boolean;
  /** Whether igni said what the chat has running. */
  ready: boolean;
  /** Whether the next letter typed is sent with Ctrl held. */
  ctrl: boolean;
}

/** What the manager needs of the screen that shows it. */
export interface TerminalManagerOptions {
  xterm: Xterm;
  labels: TerminalLabels;
  look: XtermLook;
  /** Read each terminal out to a screen reader (xterm's `screenReaderMode`). */
  screenReader: boolean;
  /** Give the first shell shown the keyboard. */
  autoFocus: boolean;
  /** Whether the keyboard may open another terminal. */
  tabs: boolean;
}

/** The last terminal shown over a transport, shown again when the screen comes back. */
const lastShown = new WeakMap<TerminalTransport, string>();

/** Open a link a shell printed, in a tab that knows nothing of this page. */
function openLink(_event: MouseEvent, url: string): void {
  if (/^https?:\/\//i.test(url)) window.open(url, "_blank", "noopener,noreferrer");
}

class TerminalTab {
  readonly element: HTMLDivElement;
  readonly term: Terminal;
  readonly fit: FitAddon;
  readonly session: TerminalSession;
  phase: TerminalPhase = { kind: "idle" };
  /** Whether xterm drew itself into the element. */
  drawn = false;
  started = false;
  /** The size igni was last told. */
  sent: { cols: number; rows: number } | null = null;
  /** The shell the tab last ran, kept for its label after it ends. */
  lastShell: string;
  /** While old output is drawn again, what xterm answers to it is not typed into the shell. */
  private replaying = 0;

  constructor(
    readonly key: number,
    calls: TerminalTransport,
    { xterm, labels, look, screenReader }: TerminalManagerOptions,
    onPhase: (tab: TerminalTab, phase: TerminalPhase) => void,
    typed: (data: string) => string,
    adopted?: TerminalInfo,
  ) {
    this.lastShell = adopted?.shell ?? "";
    this.element = document.createElement("div");
    this.element.className = "igni-terminal-screen";
    // A link's text may name another place than it goes to: the pointer shows where.
    const links: ILinkHandler = {
      activate: openLink,
      hover: (_event, url) => (this.element.title = url),
      leave: () => this.element.removeAttribute("title"),
    };
    this.term = new xterm.Terminal({
      fontFamily: look.fontFamily,
      fontSize: 12,
      cursorBlink: !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
      scrollback: 5000,
      theme: look.theme,
      // A shell's own colours stay readable on a light theme and on a host's.
      minimumContrastRatio: 4.5,
      screenReaderMode: screenReader,
      linkHandler: links,
    });
    this.fit = new xterm.FitAddon();
    this.term.loadAddon(this.fit);
    this.term.loadAddon(new xterm.WebLinksAddon(openLink));
    this.session = new TerminalSession(
      calls,
      {
        write: (text) => this.term.write(text),
        replay: (text) => {
          this.term.reset();
          this.replaying += 1;
          this.term.write(text, () => {
            this.replaying -= 1;
          });
        },
        size: () => ({ cols: this.term.cols, rows: this.term.rows }),
      },
      (phase) => onPhase(this, phase),
      labels,
      adopted,
    );
    this.term.onData((data) => {
      if (this.replaying === 0) this.session.input(typed(data));
    });
  }

  shellName(fallback: string): string {
    return this.lastShell ? this.lastShell.slice(this.lastShell.lastIndexOf("/") + 1) : fallback;
  }
}

/** Labels for tabs by shell name, numbering repeats: zsh, zsh 2, bash. */
export function numberedLabels(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} ${n}`;
  });
}

/** What a key sends with Ctrl held: `c` and `C` are 0x03, `[` is Escape; `null` for a key that has no such form. */
function withCtrl(key: string): string | null {
  if (key === " ") return "\0";
  return /^[@-_a-z]$/.test(key) ? String.fromCharCode(key.charCodeAt(0) & 0x1f) : null;
}

export class TerminalManager {
  private tabs: TerminalTab[] = [];
  private activeKey: number | null = null;
  private notice: string | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;
  private nextKey = 1;
  private online = false;
  private ready = false;
  private disposed = false;
  private ctrl = false;
  /** The person asked for the shown tab: it takes the keyboard once drawn. */
  private wantsFocus: boolean;
  private listeners = new Set<() => void>();
  private snap: TerminalsSnapshot = { tabs: [], activeKey: null, notice: null, online: false, ready: false, ctrl: false };

  constructor(
    private readonly calls: TerminalTransport,
    private readonly options: TerminalManagerOptions,
  ) {
    this.wantsFocus = options.autoFocus;
  }

  // ── For React (useSyncExternalStore) ──────────────────────────────

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  readonly snapshot = (): TerminalsSnapshot => this.snap;

  // ── The connection ────────────────────────────────────────────────

  /** An event from the host: the way to igni broke or came back, or a shell printed, which its own tab keeps. */
  message(event: WorkspaceEvent): void {
    const signal = readWorkspaceEvent(event);
    if (signal?.kind === "connection") return signal.connected ? this.connected() : this.disconnected();
    const ev = readTerminalEvent(event);
    if (ev) for (const tab of [...this.tabs]) tab.session.event(ev);
  }

  /** The way to igni is up, or back: reattach, and look for shells opened elsewhere. */
  connected(): void {
    this.online = true;
    for (const tab of this.tabs) if (tab.started) tab.session.connected();
    this.changed();
    void this.listRunning();
  }

  disconnected(): void {
    this.online = false;
    for (const tab of this.tabs) tab.session.disconnected();
    this.changed();
  }

  /** Give each shell igni runs for the chat a tab, and a chat that has none its first. */
  private async listRunning(): Promise<void> {
    let running: readonly TerminalInfo[];
    try {
      running = await this.calls.list();
    } catch {
      // An igni older than listing, or a call lost with its connection: opening one says what is wrong.
      running = [];
    }
    if (this.disposed || !this.online) return;
    const known = new Set(this.tabs.map((t) => t.session.knownId));
    for (const info of running) {
      if (known.has(info.id)) continue;
      const tab = this.addTab(info);
      if (this.activeKey === null || info.id === lastShown.get(this.calls)) this.activeKey = tab.key;
    }
    if (!this.ready && this.tabs.length === 0) this.activeKey = this.addTab().key;
    this.ready = true;
    this.changed();
  }

  // ── Tabs ──────────────────────────────────────────────────────────

  /** A new tab, shown; its shell opens once the pane has given it a size. */
  newTab(): void {
    this.activeKey = this.addTab().key;
    this.wantsFocus = true;
    this.changed();
  }

  private addTab(adopted?: TerminalInfo): TerminalTab {
    const tab = new TerminalTab(this.nextKey++, this.calls, this.options, (t, phase) => this.phaseChanged(t, phase), (data) => this.typed(data), adopted);
    this.tabs.push(tab);
    return tab;
  }

  /** Show a tab; `focus` when the person pressed it, rather than moved along the row. */
  activate(key: number, focus: boolean): void {
    if (!this.find(key)) return;
    if (this.activeKey === key) return focus ? this.focus() : undefined;
    this.activeKey = key;
    this.wantsFocus = focus;
    this.changed();
  }

  /** Close a tab and its shell. */
  closeTab(key: number): void {
    const tab = this.find(key);
    if (!tab) return;
    tab.session.dispose();
    this.remove(tab);
    this.changed();
  }

  restart(key: number): void {
    this.find(key)?.session.restart();
    this.focus();
  }

  // ── The pane ──────────────────────────────────────────────────────

  /** Show the active tab in `host`, fitted; the first time, draw its xterm and start its shell. */
  attach(host: HTMLElement): void {
    const tab = this.active();
    // A host with no size is not shown yet: a shell opened now would get a size nobody sees.
    if (!tab || host.offsetWidth === 0 || host.offsetHeight === 0) return;
    if (tab.element.parentElement !== host) host.replaceChildren(tab.element);
    if (!tab.drawn) {
      tab.term.open(tab.element);
      this.takeKeys(tab);
      tab.drawn = true;
    }
    tab.fit.fit();
    if (this.wantsFocus) {
      this.wantsFocus = false;
      tab.term.focus();
    }
    if (tab.started) return;
    tab.started = true;
    tab.sent = { cols: tab.term.cols, rows: tab.term.rows };
    if (this.online) tab.session.connected();
  }

  /** Tell igni the shown tab's size, if it moved since it was last told. */
  settle(): void {
    const tab = this.active();
    if (!tab?.started) return;
    const { cols, rows } = tab.term;
    if (tab.sent?.cols === cols && tab.sent.rows === rows) return;
    tab.sent = { cols, rows };
    tab.session.resize(cols, rows);
  }

  /** Give the shown tab the keyboard. */
  focus(): void {
    this.active()?.term.focus();
  }

  /** Press a key a touch keyboard lacks: `up`, `down`, `left` and `right`, or the text the key sends. */
  press(key: string): void {
    const tab = this.active();
    if (!tab) return;
    const arrow = { up: "A", down: "B", right: "C", left: "D" }[key];
    const lead = this.ctrl ? "\x1b[1;5" : tab.term.modes.applicationCursorKeysMode ? "\x1bO" : "\x1b[";
    this.holdCtrl(false);
    tab.session.input(arrow ? lead + arrow : key);
  }

  /** Paste as the keyboard does: a shell that asked to know a paste from typing is told. */
  paste(text: string): void {
    this.holdCtrl(false);
    this.active()?.term.paste(text);
  }

  /** Hold Ctrl for the next key, or let it go. */
  holdCtrl(held: boolean): void {
    if (this.ctrl === held) return;
    this.ctrl = held;
    this.changed();
  }

  /** What to send for what was typed; what xterm answers a program with starts with Escape, and leaves Ctrl held. */
  private typed(data: string): string {
    if (!this.ctrl || data.startsWith("\x1b")) return data;
    this.holdCtrl(false);
    return withCtrl(data) ?? data;
  }

  /** Re-theme every tab, shown or not. */
  retheme(look: XtermLook): void {
    for (const tab of this.tabs) {
      tab.term.options.theme = look.theme;
      tab.term.options.fontFamily = look.fontFamily;
    }
    this.options.look = look;
  }

  /** The screen is going: stop drawing, and leave every shell running for the chat. */
  dispose(): void {
    this.disposed = true;
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    for (const tab of this.tabs) {
      tab.session.release();
      tab.term.dispose();
      tab.element.remove();
    }
    this.tabs = [];
    this.listeners.clear();
  }

  private takeKeys(tab: TerminalTab): void {
    const keys = new TerminalKeys();
    const acts: Record<TerminalKey, (e: KeyboardEvent) => void> = {
      "new-tab": (e) => {
        e.preventDefault();
        this.newTab();
      },
      copy: (e) => {
        e.preventDefault();
        document.execCommand("copy");
        tab.term.clearSelection();
      },
      // The browser does these itself, once xterm leaves the key alone.
      paste: () => undefined,
      leave: () => undefined,
    };
    tab.term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;
      const key = keys.read(e, tab.term.hasSelection());
      if (key === null || (key === "new-tab" && !this.options.tabs)) return true;
      acts[key](e);
      return false;
    });
  }

  private phaseChanged(tab: TerminalTab, phase: TerminalPhase): void {
    if (!this.find(tab.key)) return;
    tab.phase = phase;
    if (phase.kind === "open") {
      tab.lastShell = phase.shell;
      // A shell the list found while this tab's own open was answering is
      // this tab's: the other tab goes, the shell stays.
      for (const twin of this.tabs.filter((t) => t !== tab && t.session.knownId === phase.id)) {
        twin.session.release();
        this.remove(twin);
      }
    }
    // A new tab igni refused beside others goes, and says why for a moment.
    if (phase.kind === "failed" && phase.code === "refused" && !tab.session.everOpened && this.tabs.length > 1) {
      this.showNotice(phase.message);
      this.closeTab(tab.key);
      return;
    }
    this.changed();
  }

  private showNotice(message: string): void {
    this.notice = message;
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = null;
      this.notice = null;
      this.changed();
    }, NOTICE_MS);
  }

  /** Take a tab off the screen; its neighbour is shown instead. */
  private remove(tab: TerminalTab): void {
    const at = this.tabs.indexOf(tab);
    this.tabs.splice(at, 1);
    tab.term.dispose();
    tab.element.remove();
    if (this.activeKey === tab.key) this.activeKey = (this.tabs[at] ?? this.tabs[at - 1])?.key ?? null;
  }

  private find(key: number): TerminalTab | undefined {
    return this.tabs.find((t) => t.key === key);
  }

  private active(): TerminalTab | undefined {
    return this.tabs.find((t) => t.key === this.activeKey);
  }

  private changed(): void {
    const labels = numberedLabels(this.tabs.map((t) => t.shellName(this.options.labels.shell)));
    this.snap = {
      tabs: this.tabs.map((t, i) => ({ key: t.key, label: labels[i], phase: t.phase })),
      activeKey: this.activeKey,
      notice: this.notice,
      online: this.online,
      ready: this.ready,
      ctrl: this.ctrl,
    };
    const shown = this.active()?.session.knownId;
    if (shown) lastShown.set(this.calls, shown);
    for (const fn of [...this.listeners]) fn();
  }
}
