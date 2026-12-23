import { describe, expect, it, vi } from "vitest";

import { TERMINAL_LABELS } from "./labels.js";
import { TerminalSession, type TerminalPhase } from "./terminalSession.js";
import type { AttachedTerminal, TerminalInfo } from "./transport.js";

/** igni's refusal as a transport throws it. */
function refusal(message: string, code: string) {
  return Object.assign(new Error(message), { code });
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(adopted?: TerminalInfo) {
  const written: string[] = [];
  const phases: TerminalPhase[] = [];
  let resets = 0;
  let size = { cols: 90, rows: 20 };
  const calls = {
    open: vi.fn(async (_cols: number, _rows: number) => ({ id: "t1", shell: "/bin/bash", cwd: "/w" })),
    list: vi.fn(async () => [] as TerminalInfo[]),
    attach: vi.fn(
      async (id: string): Promise<AttachedTerminal> => ({ id: id, shell: "/bin/bash", cwd: "/w", scrollback: "earlier\r\n" }),
    ),
    input: vi.fn(async (_id: string, _data: string) => {}),
    resize: vi.fn(async (_id: string, _cols: number, _rows: number) => {}),
    close: vi.fn(async (_id: string) => {}),
    subscribe: () => () => undefined,
  };
  const session = new TerminalSession(
    calls,
    {
      write: (t) => written.push(t),
      replay: (t) => {
        resets += 1;
        written.length = 0;
        written.push(t);
      },
      size: () => size,
    },
    (p) => phases.push(p),
    TERMINAL_LABELS,
    adopted,
  );
  return { session, calls, written, phases, screen: () => written.join(""), resets: () => resets, resizeTo: (cols: number, rows: number) => (size = { cols, rows }) };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const output = (id: string, data: string) => ({ channel: "terminal_output" as const, id, data });

describe("TerminalSession", () => {
  it("keeps output that arrives before the open answers, for its own terminal", async () => {
    const { session, calls, screen } = setup();
    const open = deferred<TerminalInfo>();
    calls.open.mockReturnValueOnce(open.promise);
    session.connected();
    session.event(output("t9", "hello "));
    session.event(output("other", "nope"));
    open.resolve({ id: "t9", shell: "", cwd: "" });
    await flush();
    expect(screen()).toBe("hello ");
    expect(session.current).toMatchObject({ kind: "open", id: "t9" });
  });

  it("closes a shell whose open answered after the connection dropped", async () => {
    const { session, calls } = setup();
    const open = deferred<TerminalInfo>();
    calls.open.mockReturnValueOnce(open.promise);
    session.connected();
    session.disconnected();
    expect(session.current.kind).toBe("idle");
    open.resolve({ id: "late", shell: "", cwd: "" });
    await flush();
    expect(calls.close).toHaveBeenCalledWith("late");
    expect(session.current.kind).toBe("idle");
  });

  it("an open lost with its connection is tried again on the next one", async () => {
    const { session, calls, screen } = setup();
    const open = deferred<TerminalInfo>();
    calls.open.mockReturnValueOnce(open.promise);
    session.connected();
    // The call fails before the session hears that the way to igni broke.
    open.reject(new Error("connection closed"));
    await flush();
    expect(session.current.kind).toBe("failed");
    session.disconnected();
    expect(session.current.kind).toBe("idle");
    session.connected();
    await flush();
    expect(session.current.kind).toBe("open");
    // No shell was had, so this is not a reconnect.
    expect(screen()).not.toContain(TERMINAL_LABELS.replacedLine);
  });

  it("a resync behind the same socket reattaches to the same shell and redraws it", async () => {
    const { session, calls, screen, resets } = setup();
    session.connected();
    await flush();
    session.event(output("t1", "before "));
    calls.attach.mockResolvedValueOnce({ id: "t1", shell: "/bin/bash", cwd: "/w", scrollback: "before " });
    session.connected();
    await flush();
    expect(calls.close).not.toHaveBeenCalled();
    expect(calls.open).toHaveBeenCalledTimes(1);
    expect(calls.attach).toHaveBeenCalledExactlyOnceWith("t1");
    expect(resets()).toBe(1);
    expect(screen()).toBe("before ");
    expect(session.current).toMatchObject({ kind: "open", id: "t1" });
    expect(screen()).not.toContain(TERMINAL_LABELS.replacedLine);
  });

  it("after a dropped connection it reattaches and replays what the shell printed meanwhile", async () => {
    const { session, calls, screen } = setup();
    session.connected();
    await flush();
    session.disconnected();
    expect(session.knownId).toBe("t1");
    const attach = deferred<AttachedTerminal>();
    calls.attach.mockReturnValueOnce(attach.promise);
    session.connected();
    // Output pushed before the answer is drawn after the replay.
    session.event(output("t1", "after"));
    attach.resolve({ id: "t1", shell: "/bin/bash", cwd: "/w", scrollback: "while away\r\n" });
    await flush();
    expect(screen()).toBe("while away\r\nafter");
    expect(calls.open).toHaveBeenCalledTimes(1);
  });

  it("opens a new shell, and says so, when igni no longer has the one it had", async () => {
    const { session, calls, screen } = setup();
    session.connected();
    await flush();
    session.disconnected();
    calls.attach.mockRejectedValueOnce(refusal("terminal_attach: no terminal 't1'", "not_found"));
    calls.open.mockResolvedValueOnce({ id: "t2", shell: "/bin/bash", cwd: "/w" });
    session.connected();
    await flush();
    await flush();
    expect(session.current).toMatchObject({ kind: "open", id: "t2" });
    expect(screen()).toContain(TERMINAL_LABELS.replacedLine);
  });

  it("an adopted shell reattaches on its first connection, and ended meanwhile shows as ended", async () => {
    const adopted = setup({ id: "t7", shell: "/bin/zsh", cwd: "/w" });
    adopted.session.connected();
    await flush();
    expect(adopted.calls.attach).toHaveBeenCalledExactlyOnceWith("t7");
    expect(adopted.calls.open).not.toHaveBeenCalled();
    expect(adopted.screen()).toBe("earlier\r\n");
    expect(adopted.session.everOpened).toBe(true);

    const gone = setup({ id: "t8", shell: "/bin/zsh", cwd: "/w" });
    gone.calls.attach.mockRejectedValueOnce(refusal("terminal_attach: no terminal", "not_found"));
    gone.session.connected();
    await flush();
    expect(gone.session.current).toEqual({ kind: "exited", exitCode: null });
    expect(gone.calls.open).not.toHaveBeenCalled();
  });

  it("a reattach that fails otherwise is tried again for the same shell, which is still running", async () => {
    const { session, calls } = setup({ id: "t7", shell: "", cwd: "" });
    calls.attach.mockRejectedValueOnce(refusal("terminal_attach: boom", "failed"));
    session.connected();
    await flush();
    expect(session.current).toEqual({ kind: "failed", message: "boom", final: false, code: "failed" });
    session.restart();
    await flush();
    expect(session.current).toMatchObject({ kind: "open", id: "t7" });
    expect(calls.open).not.toHaveBeenCalled();
  });

  it("a reattach lost with its connection waits for the next one", async () => {
    const { session, calls } = setup({ id: "t7", shell: "", cwd: "" });
    const attach = deferred<AttachedTerminal>();
    calls.attach.mockReturnValueOnce(attach.promise);
    session.connected();
    attach.reject(new Error("connection closed"));
    await flush();
    session.disconnected();
    expect(session.current.kind).toBe("idle");
    expect(session.knownId).toBe("t7");
  });

  it("closing the tab ends its shell; the window going leaves it running", async () => {
    const closed = setup({ id: "t7", shell: "", cwd: "" });
    closed.session.dispose();
    expect(closed.calls.close).toHaveBeenCalledExactlyOnceWith("t7");

    const released = setup();
    released.session.connected();
    await flush();
    released.session.release();
    expect(released.calls.close).not.toHaveBeenCalled();
  });

  it("an answer without a terminal is a failure the next connection retries", async () => {
    const { session, calls } = setup();
    calls.open.mockResolvedValueOnce({ id: "", shell: "", cwd: "" });
    session.connected();
    await flush();
    expect(session.current).toEqual({
      kind: "failed",
      message: "igni started no terminal",
      final: false,
      code: null,
    });
    session.connected();
    await flush();
    expect(session.current.kind).toBe("open");
  });

  it("an igni without terminals is final", async () => {
    const { session, calls } = setup();
    calls.open.mockRejectedValueOnce(refusal("unknown method: terminal_open", "unknown_method"));
    session.connected();
    await flush();
    expect(session.current).toMatchObject({ kind: "failed", final: true });
  });

  it("does nothing with input, a resize or a restart while no shell runs", async () => {
    const { session, calls } = setup();
    session.input("x");
    session.resize(1, 1);
    session.restart();
    expect(calls.input).not.toHaveBeenCalled();
    expect(calls.resize).not.toHaveBeenCalled();
    expect(calls.open).not.toHaveBeenCalled();
    session.connected();
    await flush();
    session.restart();
    expect(calls.open).toHaveBeenCalledTimes(1);
  });

  it("stays ended across a reconnect until asked", async () => {
    const { session, calls } = setup();
    session.connected();
    await flush();
    session.event({ channel: "terminal_exited", id: "t1", exitCode: 0 });
    session.disconnected();
    session.connected();
    expect(calls.open).toHaveBeenCalledTimes(1);
  });

  it("reports no phase after it is disposed", async () => {
    const { session, calls, phases } = setup();
    const open = deferred<TerminalInfo>();
    calls.open.mockReturnValueOnce(open.promise);
    session.connected();
    session.dispose();
    const seen = phases.length;
    open.resolve({ id: "t1", shell: "", cwd: "" });
    await flush();
    expect(phases.length).toBe(seen);
    expect(calls.close).toHaveBeenCalledWith("t1");
  });

  it("words an exit with and without a code", () => {
    expect(TERMINAL_LABELS.exitedLine(0)).toBe("[process exited with code 0]");
    expect(TERMINAL_LABELS.exitedLine(null)).toBe("[process exited]");
  });

  it("a second word that the way is up leaves an open that is being answered alone", async () => {
    const { session, calls } = setup();
    session.connected();
    session.connected();
    await flush();
    expect(calls.open).toHaveBeenCalledTimes(1);
    expect(calls.close).not.toHaveBeenCalled();
    expect(session.current.kind).toBe("open");
  });

  it("a reattached shell gets this screen's size", async () => {
    const { session, calls } = setup({ id: "t7", shell: "", cwd: "" });
    session.connected();
    await flush();
    expect(calls.resize).toHaveBeenCalledExactlyOnceWith("t7", 90, 20);
  });

  it("a shell that opened while the screen moved gets the new size", async () => {
    const { session, calls, resizeTo } = setup();
    session.connected();
    resizeTo(120, 40);
    await flush();
    expect(calls.open).toHaveBeenCalledExactlyOnceWith(90, 20);
    expect(calls.resize).toHaveBeenCalledExactlyOnceWith("t1", 120, 40);
  });

  it("keys that did not arrive ask for the shell again", async () => {
    const { session, calls } = setup();
    session.connected();
    await flush();
    calls.input.mockRejectedValueOnce(new Error("lost"));
    session.input("x");
    await flush();
    expect(calls.attach).toHaveBeenCalledExactlyOnceWith("t1");
    session.input("y");
    expect(calls.input).toHaveBeenLastCalledWith("t1", "y");
  });

  it("a shell refused after it was open shows the refusal and asks no more", async () => {
    const { session, calls } = setup();
    session.connected();
    await flush();
    calls.input.mockRejectedValueOnce(refusal("terminal_input: the terminal is not available here", "refused"));
    calls.attach.mockRejectedValueOnce(refusal("terminal_attach: the terminal is not available here", "refused"));
    session.input("x");
    await flush();
    await flush();
    expect(session.current).toEqual({
      kind: "failed",
      message: "the terminal is not available here",
      final: true,
      code: "refused",
    });
    session.disconnected();
    session.connected();
    await flush();
    expect(calls.open).toHaveBeenCalledTimes(1);
    expect(calls.attach).toHaveBeenCalledTimes(1);
  });
});
