// @vitest-environment jsdom
/**
 * The terminal and the files beside a chat that changes threads. The chat clears
 * its own screen before the backend moved, and puts the old thread back when the
 * move is refused; the two screens go by the relay's word alone, so in between
 * they stay with the thread the backend is still in.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const typed = vi.hoisted(() => ({ into: [] as Array<(data: string) => void>, disposed: 0 }));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    modes = {};
    textarea = null;
    constructor(readonly options: Record<string, unknown>) {}
    onData(fn: (data: string) => void) {
      typed.into.push(fn);
    }
    write(_: string, done?: () => void) {
      done?.();
    }
    dispose() {
      typed.disposed++;
    }
    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler() {}
    reset() {}
    focus() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));

import type { ChatEvent } from "./events.js";
import { Files } from "./files/index.js";
import { FRESH_DEBOUNCE_MS } from "./files/useProject.js";
import type { WorkspaceEvent } from "./screens/workspace.js";
import { Terminal } from "./terminal/index.js";
import type { ChatTransport } from "./transport.js";
import { useChat } from "./useChat.js";

beforeEach(() => {
  typed.into = [];
  typed.disposed = 0;
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const wait = (ms = 0) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

/** One host backend: the chat's, the terminal's and the files' calls, and one stream of events to all three. */
function backend() {
  const listeners = new Set<(event: never) => void>();
  const subscribe = (fn: (event: never) => void) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  };
  let thread = "s1";
  let answer: { yes: () => void; no: (e: Error) => void } = { yes: () => undefined, no: () => undefined };
  const move = (to: string) =>
    new Promise<void>((yes, no) => {
      answer = { yes, no };
    }).then(() => {
      thread = to;
      listeners.forEach((fn) => fn({ type: "workspace_entered", session_id: to } as never));
    });
  const chat = {
    subscribe: subscribe as (fn: (event: ChatEvent) => void) => () => void,
    send: vi.fn(async () => {}),
    listThreads: vi.fn(async () => []),
    newThread: vi.fn(async () => {
      await move("s2");
      return { session_id: "s2" };
    }),
    openThread: vi.fn(async (id: string) => {
      await move(id);
      return [];
    }),
  } as unknown as ChatTransport;
  const shell = (id: string) => ({ id, shell: `/bin/${id}`, cwd: "/" });
  const terminal = {
    subscribe: subscribe as (fn: (event: WorkspaceEvent) => void) => () => void,
    list: vi.fn(async () => [shell(`${thread}-sh`)]),
    open: vi.fn(async () => shell("new")),
    attach: vi.fn(async (id: string) => ({ ...shell(id), scrollback: "" })),
    input: vi.fn(async (_id: string, _data: string) => {}),
    resize: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
  const files = {
    subscribe: subscribe as (fn: (event: WorkspaceEvent) => void) => () => void,
    list: vi.fn(async () => ({ paths: [`${thread}.md`], total: 1 })),
    readText: vi.fn(async (path: string) => ({ contents: path, size: 1 })),
    readBytes: vi.fn(),
  };
  return { chat, terminal, files, yes: () => act(async () => answer.yes()), no: () => act(async () => answer.no(new Error("no such thread"))) };
}

async function beside() {
  const host = backend();
  render(
    <>
      <Terminal transport={host.terminal} layout="full" />
      <Files transport={host.files} layout="full" />
    </>,
  );
  const { result } = renderHook(() => useChat(host.chat));
  await wait();
  await wait();
  expect(screen.getByRole("tab", { name: /s1-sh/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "s1.md" }));
  await wait();
  return { ...host, chatNow: () => result.current, result };
}

describe("while the chat is on its way to another thread", () => {
  it.each([
    ["a new thread", (c: ReturnType<typeof useChat>) => c.newThread()],
    ["an earlier thread", (c: ReturnType<typeof useChat>) => c.openThread("s2")],
  ])("keeps the shells and files where the backend is, then follows it to %s", async (_, go) => {
    const { chatNow, terminal, files, yes } = await beside();
    const asked = () => [terminal.list, terminal.attach, terminal.open, files.list, files.readText].map((f) => f.mock.calls.length);
    const before = asked();
    let moving!: Promise<unknown>;
    act(() => void (moving = go(chatNow())));
    await wait(FRESH_DEBOUNCE_MS + 30);
    expect(asked()).toEqual(before);
    expect(typed.disposed).toBe(0);
    // What is typed meanwhile is the shell's that is on the screen.
    act(() => typed.into.at(-1)!("ls\r"));
    expect(terminal.input).toHaveBeenLastCalledWith("s1-sh", "ls\r");

    await yes();
    await act(async () => void (await moving));
    await wait(FRESH_DEBOUNCE_MS + 30);
    expect(chatNow().threadId).toBe("s2");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["s2-sh", "s1.md"]);
    expect(screen.getByRole("button", { name: "s2.md" })).toBeTruthy();
    act(() => typed.into.at(-1)!("pwd\r"));
    expect(terminal.input).toHaveBeenLastCalledWith("s2-sh", "pwd\r");
    expect(terminal.close).not.toHaveBeenCalled();
    expect(terminal.open).not.toHaveBeenCalled();
  });

  it("leaves both as they were when the move is refused", async () => {
    const { chatNow, terminal, files, no } = await beside();
    const lists = [terminal.list.mock.calls.length, files.list.mock.calls.length];
    let moving!: Promise<unknown>;
    act(() => void (moving = chatNow().newThread()));
    expect(chatNow().threadId).toBeNull();
    await wait();
    await no();
    await act(async () => void (await moving));
    await wait(FRESH_DEBOUNCE_MS + 30);
    expect([terminal.list.mock.calls.length, files.list.mock.calls.length]).toEqual(lists);
    expect(typed.disposed).toBe(0);
    expect(screen.getByRole("tab", { name: /s1-sh/ })).toBeTruthy();
    act(() => typed.into.at(-1)!("x"));
    expect(terminal.input).toHaveBeenLastCalledWith("s1-sh", "x");
    expect(terminal.close).not.toHaveBeenCalled();
  });
});
