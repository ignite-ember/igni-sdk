// @vitest-environment jsdom
/**
 * The terminal against a stand-in for the host's transport, with xterm stood
 * in for: jsdom has no layout to measure cells in, and what is tested here is
 * the wiring — what is sent to igni, what reaches each tab's screen, and that
 * the screen going ends nothing.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceAccess, WorkspaceEvent } from "../screens/workspace.js";
import { TERMINAL_LABELS } from "./labels.js";
import { Terminal, type TerminalProps } from "./Terminal.js";
import { NOTICE_MS, numberedLabels } from "./terminalManager.js";
import { RESIZE_DEBOUNCE_MS } from "./TerminalPane.js";
import type { TerminalInfo } from "./transport.js";

const xterm = vi.hoisted(() => {
  class FakeTerminal {
    static all: FakeTerminal[] = [];
    cols = 80;
    rows = 24;
    /** The size the next fit lands on. */
    fitsTo: { cols: number; rows: number } | null = null;
    written: string[] = [];
    disposed = false;
    focused = 0;
    pasted: string[] = [];
    selection = false;
    modes = { applicationCursorKeysMode: false };
    /** Set to hold back the end of a write, as a long replay takes. */
    slow: Array<() => void> | null = null;
    links: ((e: unknown, url: string) => void) | null = null;
    textarea: HTMLTextAreaElement | null = null;
    private dataListener: ((data: string) => void) | null = null;
    private keyHandler: (e: KeyboardEvent) => boolean = () => true;
    constructor(readonly options: Record<string, unknown>) {
      FakeTerminal.all.push(this);
    }
    loadAddon(addon: { term?: FakeTerminal; onLink?: (e: unknown, url: string) => void }) {
      addon.term = this;
      if (addon.onLink) this.links = addon.onLink;
    }
    open(el: HTMLElement) {
      this.textarea = document.createElement("textarea");
      // As xterm: a key its handler lets through is taken from the browser.
      this.textarea.addEventListener("keydown", (e) => {
        if (this.keyHandler(e)) e.preventDefault();
      });
      el.appendChild(this.textarea);
    }
    attachCustomKeyEventHandler(fn: (e: KeyboardEvent) => boolean) {
      this.keyHandler = fn;
    }
    onData(fn: (data: string) => void) {
      this.dataListener = fn;
    }
    type(data: string) {
      this.dataListener?.(data);
    }
    write(text: string, done?: () => void) {
      this.written.push(text);
      if (done && this.slow) this.slow.push(done);
      else done?.();
    }
    reset() {
      this.written = [];
    }
    focus() {
      this.focused += 1;
      this.textarea?.focus();
    }
    paste(text: string) {
      this.pasted.push(text);
    }
    hasSelection() {
      return this.selection;
    }
    clearSelection() {
      this.selection = false;
    }
    dispose() {
      this.disposed = true;
    }
    get screen(): string {
      return this.written.join("");
    }
  }
  class FakeFit {
    term?: FakeTerminal;
    fit() {
      if (this.term?.fitsTo) Object.assign(this.term, this.term.fitsTo);
    }
  }
  class FakeLinks {
    constructor(readonly onLink: (e: unknown, url: string) => void) {}
  }
  return { FakeTerminal, FakeFit, FakeLinks };
});

vi.mock("@xterm/xterm", () => ({ Terminal: xterm.FakeTerminal }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: xterm.FakeFit }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: xterm.FakeLinks }));

let observers: Array<() => void> = [];
let width = 400;

beforeEach(() => {
  xterm.FakeTerminal.all = [];
  observers = [];
  width = 400;
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => width);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly cb: (entries: unknown[]) => void) {}
      observe() {
        const fire = () => this.cb([]);
        observers.push(fire);
      }
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const refusal = (message: string, code: string) => Object.assign(new Error(message), { code });

/** igni's side of one chat: its running shells, what each printed, and what is open. */
function fakeIgni(access: WorkspaceAccess = { terminal: true, files: true }) {
  const listeners = new Set<(event: WorkspaceEvent) => void>();
  let running: TerminalInfo[] = [];
  const printed = new Map<string, string>();
  let n = 0;
  const transport = {
    access: vi.fn(async () => ({ ...access })),
    open: vi.fn(async (_cols: number, _rows: number): Promise<TerminalInfo> => {
      const opened = { id: `t${++n}`, shell: "/bin/zsh", cwd: "/repo" };
      running.push(opened);
      return opened;
    }),
    list: vi.fn(async () => [...running]),
    attach: vi.fn(async (id: string) => {
      const found = running.find((t) => t.id === id);
      if (!found) throw refusal(`terminal_attach: no terminal '${id}' is open in this chat`, "not_found");
      return { ...found, scrollback: printed.get(id) ?? "" };
    }),
    input: vi.fn(async (_id: string, _data: string) => {}),
    resize: vi.fn(async (_id: string, _cols: number, _rows: number) => {}),
    close: vi.fn(async (id: string) => {
      running = running.filter((t) => t.id !== id);
    }),
    subscribe: vi.fn((fn: (event: WorkspaceEvent) => void) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    }),
  };
  const send = (event: WorkspaceEvent) => act(async () => [...listeners].forEach((fn) => fn(event)));
  return {
    transport,
    access,
    listeners,
    ids: () => running.map((t) => t.id),
    restarted: () => (running = []),
    push: async (channel: string, payload: Record<string, unknown> = {}) => {
      if (channel === "terminal_output") {
        const id = String(payload.terminal_id);
        printed.set(id, (printed.get(id) ?? "") + String(payload.data));
      }
      await send({ type: "push_notification", channel, payload } as WorkspaceEvent);
    },
    /** The chat is in another thread, with shells of its own. */
    entered: (own: TerminalInfo[]) => {
      running = own;
      return send({ type: "workspace_entered", session_id: "s2" } as WorkspaceEvent);
    },
    connection: (connected: boolean) => send({ type: "workspace_connection", connected } as WorkspaceEvent),
  };
}

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

async function mount(props: Partial<TerminalProps> = {}, igni = fakeIgni()) {
  const view = render(<Terminal transport={igni.transport} {...props} />);
  await settle();
  await settle();
  const term = (i = xterm.FakeTerminal.all.length - 1) => xterm.FakeTerminal.all[i];
  return { ...igni, igni, calls: igni.transport, view, term };
}

const tabs = () => screen.queryAllByRole("tab");
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const newTab = () => press("New terminal");
const resized = () => act(async () => observers.forEach((fire) => fire()));

function keydown(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
}

describe("the terminal", () => {
  it("opens a first shell at the fitted size, named after it, and leaves the focus where it was", async () => {
    const { calls, term } = await mount();
    expect(calls.open).toHaveBeenCalledExactlyOnceWith(80, 24);
    expect(term().focused).toBe(0);
    expect(tabs().map((t) => t.textContent)).toEqual(["zsh"]);
    expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
    const panel = screen.getByRole("tabpanel");
    expect(panel.getAttribute("aria-labelledby")).toBe(tabs()[0].id);
    expect(tabs()[0].getAttribute("aria-controls")).toBe(panel.id);
    expect(screen.getByRole("tablist").getAttribute("aria-owns")).toBe(tabs()[0].id);
  });

  it("takes the keyboard at once when asked to", async () => {
    const { term } = await mount({ autoFocus: true });
    expect(term().focused).toBe(1);
  });

  it("opens nothing until its panel is shown", async () => {
    width = 0;
    const { calls } = await mount();
    expect(calls.open).not.toHaveBeenCalled();
    width = 400;
    await resized();
    expect(calls.open).toHaveBeenCalledTimes(1);
  });

  it("writes a tab's own output and ignores another's", async () => {
    const { push, term } = await mount();
    await push("terminal_output", { terminal_id: "t1", data: "$ " });
    await push("terminal_output", { terminal_id: "other", data: "nope" });
    await push("process_line", { pid: 1, line: "nope" });
    expect(term().screen).toBe("$ ");
  });

  it("sends what is typed", async () => {
    const { calls, term } = await mount();
    act(() => term().type("ls\r"));
    expect(calls.input).toHaveBeenCalledExactlyOnceWith("t1", "ls\r");
  });

  it("refits on a resize and tells igni the new size once it settles", async () => {
    const { calls, term } = await mount();
    vi.useFakeTimers();
    term().fitsTo = { cols: 100, rows: 30 };
    await resized();
    await resized();
    expect(calls.resize).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(RESIZE_DEBOUNCE_MS));
    expect(calls.resize).toHaveBeenCalledExactlyOnceWith("t1", 100, 30);
    await resized();
    act(() => void vi.advanceTimersByTime(RESIZE_DEBOUNCE_MS));
    expect(calls.resize).toHaveBeenCalledTimes(1);
  });

  it("a new tab opens its own shell and takes the focus", async () => {
    const { calls, term } = await mount();
    await newTab();
    expect(calls.open).toHaveBeenCalledTimes(2);
    expect(tabs().map((t) => t.getAttribute("aria-selected"))).toEqual(["false", "true"]);
    expect(term(1).focused).toBe(1);
    act(() => term(1).type("x"));
    expect(calls.input).toHaveBeenCalledWith("t2", "x");
  });

  it("numbers tabs that share a shell's name", async () => {
    await mount();
    await newTab();
    await newTab();
    expect(tabs().map((t) => t.textContent)).toEqual(["zsh", "zsh 2", "zsh 3"]);
    expect(numberedLabels(["zsh", "bash", "zsh"])).toEqual(["zsh", "bash", "zsh 2"]);
  });

  it("switching tabs shows that tab's screen, fitted, sized and focused", async () => {
    const { calls, term } = await mount();
    await newTab();
    vi.useFakeTimers();
    term(0).fitsTo = { cols: 90, rows: 20 };
    await act(async () => void fireEvent.click(tabs()[0]));
    await resized();
    act(() => void vi.advanceTimersByTime(RESIZE_DEBOUNCE_MS));
    const panel = screen.getByRole("tabpanel");
    expect(panel.contains(term(0).textarea)).toBe(true);
    expect(panel.contains(term(1).textarea)).toBe(false);
    expect(term(0).focused).toBe(1);
    expect(calls.resize).toHaveBeenCalledExactlyOnceWith("t1", 90, 20);
  });

  it("moves along the tabs with the arrow keys, which keep the focus on the row", async () => {
    const { term } = await mount();
    await newTab();
    tabs()[1].focus();
    await act(async () => void fireEvent.keyDown(tabs()[1], { key: "ArrowRight" }));
    expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs()[0]);
    expect(term(0).focused).toBe(0);
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1]);
  });

  it("Delete closes the tab the keyboard is on, and its neighbour takes the focus", async () => {
    const { calls } = await mount();
    await newTab();
    tabs()[1].focus();
    await act(async () => void fireEvent.keyDown(tabs()[1], { key: "Delete" }));
    expect(calls.close).toHaveBeenCalledExactlyOnceWith("t2");
    expect(document.activeElement).toBe(tabs()[0]);
  });

  it("closing a tab closes that shell only", async () => {
    const { calls, term } = await mount();
    await newTab();
    await press("Close zsh");
    expect(calls.close).toHaveBeenCalledExactlyOnceWith("t1");
    expect(term(0).disposed).toBe(true);
    expect(tabs().map((t) => t.textContent)).toEqual(["zsh"]);
    expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
  });

  it("closing the last tab leaves a way to open another", async () => {
    const { calls } = await mount();
    await press("Close zsh");
    expect(tabs()).toEqual([]);
    expect(screen.getByText("No terminal is open.")).toBeTruthy();
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "New terminal" })[1]));
    expect(calls.open).toHaveBeenCalledTimes(2);
    expect(tabs()).toHaveLength(1);
  });

  it("a ninth terminal igni refuses goes, with its message, and the rest stay", async () => {
    const { calls } = await mount();
    vi.useFakeTimers();
    calls.open.mockRejectedValueOnce(refusal("terminal_open: this window already has 8 terminals open", "refused"));
    await newTab();
    expect(tabs()).toHaveLength(1);
    expect(screen.getByText("this window already has 8 terminals open")).toBeTruthy();
    expect(calls.close).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(NOTICE_MS));
    expect(screen.queryByText("this window already has 8 terminals open")).toBeNull();
  });

  it("an exited shell's tab is marked, and Enter starts a new one", async () => {
    const { calls, push, term } = await mount();
    await push("terminal_exited", { terminal_id: "t1", exit_code: 3 });
    expect(term().screen).toContain("[process exited with code 3]");
    expect(tabs()[0].textContent).toBe("zshexited");
    expect(screen.getByText("Press Enter to start a new shell.")).toBeTruthy();
    act(() => term().type("x"));
    expect(calls.input).not.toHaveBeenCalled();
    await act(async () => term().type("\r"));
    expect(calls.open).toHaveBeenCalledTimes(2);
    expect(tabs()[0].textContent).toBe("zsh");
  });

  it("starts a new shell from the button after an exit, with the keyboard in it", async () => {
    const { calls, push, term } = await mount();
    await push("terminal_exited", { terminal_id: "t1", exit_code: null });
    await press("New shell");
    expect(calls.open).toHaveBeenCalledTimes(2);
    expect(term().focused).toBe(1);
  });

  it("shows a refusal of the first terminal plainly and does not ask again", async () => {
    const igni = fakeIgni();
    igni.transport.open.mockRejectedValue(refusal("terminal_open: the terminal is not available here", "refused"));
    await mount({}, igni);
    expect(screen.getByText("the terminal is not available here")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await igni.connection(false);
    await igni.connection(true);
    expect(igni.transport.open).toHaveBeenCalledTimes(1);
  });

  it("offers to try again after a failure that is not a refusal", async () => {
    const igni = fakeIgni();
    igni.transport.open.mockRejectedValueOnce(new Error("RPC terminal_open timed out"));
    await mount({}, igni);
    await press("Try again");
    expect(igni.transport.open).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("RPC terminal_open timed out")).toBeNull();
  });

  it("follows the theme, on every tab", async () => {
    const { term } = await mount();
    await newTab();
    const before = [term(0).options.theme, term(1).options.theme];
    await act(async () => document.documentElement.setAttribute("data-theme", "light"));
    expect(term(0).options.theme).not.toBe(before[0]);
    expect(term(1).options.theme).not.toBe(before[1]);
    document.documentElement.removeAttribute("data-theme");
  });

  it("shows the host's words", async () => {
    const { push } = await mount({ labels: { title: "Shell", exited: "beendet", restartHint: "Eingabe startet neu." } });
    expect(screen.getByRole("heading", { name: "Shell" })).toBeTruthy();
    await push("terminal_exited", { terminal_id: "t1", exit_code: 0 });
    expect(screen.getByText("beendet")).toBeTruthy();
    expect(screen.getByText("Eingabe startet neu.")).toBeTruthy();
  });

  it("with its tabs switched off is one shell and no row", async () => {
    await mount({ features: { tabs: false } });
    expect(tabs()).toEqual([]);
    expect(screen.queryByRole("button", { name: "New terminal" })).toBeNull();
    expect(screen.getByRole("group", { name: "Terminal" })).toBeTruthy();
  });
});

describe("the narrow form", () => {
  it("shows a row of tabs only once there is more than one shell", async () => {
    const { calls } = await mount({ layout: "compact" });
    expect(tabs()).toEqual([]);
    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(screen.getByRole("group", { name: "Terminal" })).toBeTruthy();
    await newTab();
    expect(tabs()).toHaveLength(2);
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(tabs()[1].id);
    await press("Close zsh 2");
    expect(tabs()).toEqual([]);
    expect(calls.close).toHaveBeenCalledExactlyOnceWith("t2");
  });
});

describe("a broken way to igni", () => {
  it("reattaches every tab to its own shell, redrawn and sized, when it comes back", async () => {
    const { calls, connection, term, push } = await mount();
    await newTab();
    await push("terminal_output", { terminal_id: "t1", data: "one$ " });
    await connection(false);
    expect(screen.getByText("Reconnecting…")).toBeTruthy();
    act(() => term(0).type("lost"));
    expect(calls.input).not.toHaveBeenCalled();
    await connection(true);
    expect(screen.queryByText("Reconnecting…")).toBeNull();
    expect(calls.open).toHaveBeenCalledTimes(2);
    expect(calls.attach.mock.calls.map((c) => c[0]).sort()).toEqual(["t1", "t2"]);
    expect(term(0).screen).toBe("one$ ");
    expect(calls.resize.mock.calls.map((c) => c[0]).sort()).toEqual(["t1", "t2"]);
    act(() => term(0).type("a"));
    expect(calls.input).toHaveBeenCalledExactlyOnceWith("t1", "a");
  });

  it("gives every tab a new shell, and says so, when igni lost them", async () => {
    const { calls, connection, term, restarted } = await mount();
    await newTab();
    await connection(false);
    restarted();
    await connection(true);
    await settle();
    expect(calls.open).toHaveBeenCalledTimes(4);
    expect(tabs()).toHaveLength(2);
    expect(term(0).screen).toContain(TERMINAL_LABELS.replacedLine);
    expect(term(1).screen).toContain(TERMINAL_LABELS.replacedLine);
  });

  it("does not type into the shell what xterm answers to a replayed query", async () => {
    const { calls, connection, term } = await mount();
    term().slow = [];
    await connection(false);
    await connection(true);
    act(() => term().type("\x1b[?1;2c"));
    expect(calls.input).not.toHaveBeenCalled();
    act(() => term().slow!.forEach((done) => done()));
    act(() => term().type("ls"));
    expect(calls.input).toHaveBeenCalledExactlyOnceWith("t1", "ls");
  });
});

describe("a shell the list finds while its own open is still being answered", () => {
  it("is one tab, and stays running", async () => {
    const { calls, connection } = await mount();
    let answer!: (t: TerminalInfo) => void;
    const opened = { id: "t9", shell: "/bin/zsh", cwd: "/repo" };
    calls.open.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await newTab();
    calls.list.mockResolvedValueOnce([{ id: "t1", shell: "/bin/zsh", cwd: "/repo" }, opened]);
    await connection(true);
    await act(async () => answer(opened));
    expect(tabs()).toHaveLength(2);
    expect(calls.close).not.toHaveBeenCalled();
  });
});

describe("the chat going to another thread", () => {
  it("shows that thread's shells, and leaves the others running without a word to them", async () => {
    const { calls, entered, push, term } = await mount({ autoFocus: true });
    await newTab();
    const before = calls.input.mock.calls.length;
    await entered([{ id: "z1", shell: "/bin/bash", cwd: "/repo" }]);
    await settle();
    expect(tabs().map((t) => t.textContent)).toEqual(["bash"]);
    expect(calls.attach).toHaveBeenLastCalledWith("z1");
    expect(calls.close).not.toHaveBeenCalled();
    expect(calls.input).toHaveBeenCalledTimes(before);
    // Its keyboard is the chat's now: the switch was made there.
    expect(term().focused).toBe(0);
    await push("terminal_output", { terminal_id: "t1", data: "left behind" });
    await push("terminal_output", { terminal_id: "z1", data: "here" });
    expect(term().screen).toBe("here");
  });
});

describe("the screen going and coming back", () => {
  it("leaves every shell running and stops listening", async () => {
    const { calls, view, term, ids, listeners } = await mount();
    await newTab();
    view.unmount();
    expect(calls.close).not.toHaveBeenCalled();
    expect(ids()).toEqual(["t1", "t2"]);
    expect(term(0).disposed && term(1).disposed).toBe(true);
    expect(listeners.size).toBe(0);
  });

  it("finds the running shells again, with their scrollback, on the one shown last", async () => {
    const first = await mount();
    await newTab();
    await first.push("terminal_output", { terminal_id: "t2", data: "built ok\r\n$ " });
    first.view.unmount();
    xterm.FakeTerminal.all = [];

    await mount({}, first.igni);
    expect(first.calls.open).toHaveBeenCalledTimes(2);
    expect(tabs().map((t) => t.textContent)).toEqual(["zsh", "zsh 2"]);
    expect(tabs()[1].getAttribute("aria-selected")).toBe("true");
    expect(xterm.FakeTerminal.all[1].screen).toBe("built ok\r\n$ ");
    // The other tab reattaches when it is shown.
    expect(first.calls.attach).toHaveBeenCalledExactlyOnceWith("t2");
    await act(async () => void fireEvent.click(tabs()[0]));
    expect(first.calls.attach).toHaveBeenLastCalledWith("t1");
  });
});

describe("whether the terminal is open here", () => {
  it("asks first, and says only that it is not available when it is closed", async () => {
    const { calls } = await mount({}, fakeIgni({ terminal: false, files: true }));
    expect(screen.getByText("Not available here")).toBeTruthy();
    expect(screen.getByText("Ask whoever manages this app to turn on the terminal.")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(calls.open).not.toHaveBeenCalled();
    expect(calls.list).not.toHaveBeenCalled();
    expect(xterm.FakeTerminal.all).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "New terminal" })).toBeNull();
  });

  it("goes when it is switched off while a shell is open, and comes back when it is switched on", async () => {
    const { access, push, term, calls } = await mount();
    access.terminal = false;
    await push("workspace_access_changed");
    expect(screen.getByText("Not available here")).toBeTruthy();
    expect(term(0).disposed).toBe(true);
    access.terminal = true;
    await push("workspace_access_changed");
    await settle();
    expect(screen.queryByText("Not available here")).toBeNull();
    expect(calls.list).toHaveBeenCalledTimes(2);
  });

  it("an answer that is no plain yes is a no", async () => {
    await mount({}, fakeIgni({ terminal: "true", files: true } as unknown as WorkspaceAccess));
    expect(screen.getByText("Not available here")).toBeTruthy();
  });

  it("says why it could not ask, and asks again", async () => {
    const igni = fakeIgni();
    igni.transport.access.mockRejectedValueOnce(new Error("The server is away."));
    await mount({}, igni);
    expect(screen.getByRole("alert").textContent).toContain("The server is away.");
    await press("Try again");
    await settle();
    expect(tabs()).toHaveLength(1);
  });
});

describe("the keyboard", () => {
  it("a key typed in the terminal reaches nothing around it, and one typed on its tabs does", async () => {
    const { term } = await mount();
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    act(() => void keydown(term().textarea!, { key: "Escape" }));
    act(() => void keydown(term().textarea!, { key: "f", metaKey: true }));
    expect(outside).not.toHaveBeenCalled();
    act(() => void keydown(tabs()[0], { key: "Escape" }));
    expect(outside).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", outside);
  });

  it("Escape then Tab leaves the terminal: the browser and a sheet's trap get that Tab", async () => {
    const { term } = await mount();
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    let tab!: KeyboardEvent;
    act(() => void (tab = keydown(term().textarea!, { key: "Tab" })));
    expect(tab.defaultPrevented).toBe(true);
    act(() => void keydown(term().textarea!, { key: "Escape" }));
    act(() => void (tab = keydown(term().textarea!, { key: "Tab" })));
    expect(tab.defaultPrevented).toBe(false);
    expect(outside).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", outside);
  });

  it("says how to leave, to a screen reader always and on screen when the keyboard came in by Tab", async () => {
    const { term } = await mount();
    const panel = screen.getByRole("tabpanel");
    const hint = document.getElementById(panel.getAttribute("aria-describedby")!)!;
    expect(hint.textContent).toBe("Press Escape, then Tab, to leave the terminal.");
    expect(hint.dataset.shown).toBeUndefined();
    act(() => void fireEvent.keyUp(term().textarea!, { key: "Tab" }));
    expect(hint.dataset.shown).toBe("true");
    act(() => void keydown(term().textarea!, { key: "l" }));
    expect(hint.dataset.shown).toBeUndefined();
  });

  it("⌃⇧` opens another tab, unless tabs are switched off", async () => {
    const { calls, term, view } = await mount();
    const combo = { code: "Backquote", key: "~", ctrlKey: true, shiftKey: true };
    await act(async () => void keydown(term().textarea!, combo));
    expect(calls.open).toHaveBeenCalledTimes(2);
    view.unmount();
    const single = await mount({ features: { tabs: false } });
    await act(async () => void keydown(single.term().textarea!, combo));
    expect(single.calls.open).toHaveBeenCalledTimes(1);
  });

  it("copies what is selected with Ctrl+C, and the selection goes", async () => {
    const { term } = await mount();
    const exec = vi.fn(() => true);
    Object.assign(document, { execCommand: exec });
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await newTab();
    term().selection = true;
    act(() => void keydown(term().textarea!, { key: "c", code: "KeyC", ctrlKey: true }));
    expect(exec).toHaveBeenCalledExactlyOnceWith("copy");
    expect(term().selection).toBe(false);
  });
});

describe("links a shell printed", () => {
  it("open away from the page, and only web addresses do", async () => {
    const { term } = await mount();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "ssh://host"]) {
      term().links!({}, url);
      (term().options.linkHandler as { activate: (e: unknown, url: string) => void }).activate({}, url);
    }
    expect(open).not.toHaveBeenCalled();
    term().links!({}, "https://igni.sh/docs");
    expect(open).toHaveBeenCalledExactlyOnceWith("https://igni.sh/docs", "_blank", "noopener,noreferrer");
  });

  it("show where they really go", async () => {
    const { term } = await mount();
    const links = term().options.linkHandler as { hover: (e: unknown, url: string) => void; leave: () => void };
    const drawn = term().textarea!.parentElement!;
    links.hover({}, "https://elsewhere.example");
    expect(drawn.title).toBe("https://elsewhere.example");
    links.leave();
    expect(drawn.title).toBe("");
  });
});

describe("a touch screen", () => {
  const touch = () =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("coarse"),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));

  it("has the keys a phone's keyboard lacks", async () => {
    touch();
    const { calls, term } = await mount();
    const send = async (name: string) => {
      calls.input.mockClear();
      await press(name);
      return calls.input.mock.calls[0]?.[1];
    };
    expect(await send("Esc")).toBe("\x1b");
    expect(await send("Tab")).toBe("\t");
    expect(await send("Ctrl C")).toBe("\x03");
    expect(await send("Up")).toBe("\x1b[A");
    term().modes.applicationCursorKeysMode = true;
    expect(await send("Left")).toBe("\x1bOD");
  });

  it("holds Ctrl for the next key only, whatever a program says meanwhile", async () => {
    touch();
    const { calls, term } = await mount();
    const held = () => screen.getByRole("button", { name: "Ctrl" }).getAttribute("aria-pressed");
    const sent = () => calls.input.mock.calls.map(([, data]) => data).join("");
    await press("Ctrl");
    expect(held()).toBe("true");
    // What xterm answers a program's question with is not the person's key.
    act(() => term().type("\x1b[1;1R"));
    expect(held()).toBe("true");
    act(() => term().type("r"));
    expect(held()).toBe("false");
    act(() => term().type("r"));
    await press("Ctrl");
    await press("Right");
    expect(sent()).toBe("\x1b[1;1R\x12r\x1b[1;5C");
    expect(held()).toBe("false");
    await press("Ctrl");
    await press("Ctrl");
    expect(held()).toBe("false");
  });

  it("lets go of Ctrl for a key that has no such form, and for a paste", async () => {
    touch();
    vi.stubGlobal("navigator", { platform: "iPhone", clipboard: { readText: async () => "ls" } });
    const { calls, term } = await mount();
    const held = () => screen.getByRole("button", { name: "Ctrl" }).getAttribute("aria-pressed");
    await press("Ctrl");
    act(() => term().type("é"));
    expect(calls.input).toHaveBeenLastCalledWith("t1", "é");
    expect(held()).toBe("false");
    await press("Ctrl");
    await press("Paste");
    await settle();
    expect(term().pasted).toEqual(["ls"]);
    expect(held()).toBe("false");
  });

  it("pastes through xterm, and a no to the browser pastes nothing", async () => {
    touch();
    const readText = vi.fn(async () => "echo hi\n");
    vi.stubGlobal("navigator", { platform: "iPhone", clipboard: { readText } });
    const { term } = await mount();
    await press("Paste");
    expect(term().pasted).toEqual(["echo hi\n"]);
    readText.mockRejectedValueOnce(new Error("denied"));
    await press("Paste");
    expect(term().pasted).toHaveLength(1);
  });

  it("goes without them where the host leaves them out, and with a mouse", async () => {
    await mount();
    expect(screen.queryByRole("toolbar")).toBeNull();
    cleanup();
    touch();
    await mount({ features: { keys: false } });
    expect(screen.queryByRole("toolbar")).toBeNull();
  });
});
