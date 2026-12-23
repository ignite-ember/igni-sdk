import { afterEach, describe, expect, it } from "vitest";

import { Backoff } from "./backoff.js";
import { IgniClient } from "./client.js";
import { relay, RelayRefused, type RelayOptions } from "./relay.js";
import { Fleet, Local } from "./targets.js";
import { FakeIgni } from "./testing/fakeIgni.js";

let fake: FakeIgni;
let igni: IgniClient | null = null;

afterEach(async () => {
  await igni?.close();
  igni = null;
  fake.close();
});

type Sent = Record<string, unknown>;

/** What igni answers in a cloud VM whose profile opens both. */
const VM = { terminal: true, files: true, vm: true };
/** An igni from before it could be asked. */
const OLD = { get_workspace_access: { error: "Unknown RPC method: get_workspace_access", code: "unknown_method" } };
const SHELL = { shell: "/bin/bash", cwd: "/work" };

async function start(options: RelayOptions = {}, answers: Record<string, unknown> = {}, through: "local" | "approver" | "fleet" = "local") {
  let made = 0;
  fake = new FakeIgni({
    answers: {
      get_workspace_access: VM,
      terminal_open: () => ({ terminal_id: `t${++made}`, ...SHELL }),
      terminal_attach: (args: Sent) => ({ terminal_id: args.terminal_id, ...SHELL, scrollback: "before" }),
      terminal_list: { terminals: [{ terminal_id: "t1", ...SHELL }] },
      terminal_input: (args: Sent) => ({ terminal_id: args.terminal_id }),
      terminal_resize: (args: Sent) => ({ terminal_id: args.terminal_id }),
      terminal_close: (args: Sent) => ({ terminal_id: args.terminal_id }),
      complete_files: { matches: ["README.md"], total: 1, directories: [] },
      read_file: { path: "/work/README.md", contents: "# Hi", size: 4, language: "markdown" },
      read_file_bytes: { path: "/work/a.png", data: "AAAA", size: 3, media_type: "image/png" },
      ...answers,
    } as never,
  });
  await fake.start();
  const target =
    through === "fleet"
      ? new Fleet(fake.httpUrl, { auth: { token: async () => "t" } })
      : new Local({ url: fake.wsUrl, approverToken: through === "approver" ? "a" : undefined });
  igni = await new IgniClient(target, { backoff: new Backoff({ first: 0.01, attempts: 8 }) }).connect();
  const session = await igni.sessions.create();
  const sent: Sent[] = [];
  const chat = relay(session, { send: (event) => void sent.push(event) }, options);
  return { chat, sent, session };
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
}

const quiet = () => new Promise((r) => setTimeout(r, 40));

function print(id: string, data: string): void {
  fake.broadcast({ type: "push_notification", channel: "terminal_output", payload: { terminal_id: id, data } });
}

const printed = (sent: Sent[]) =>
  sent.filter((e) => e.channel === "terminal_output").map((e) => (e.payload as { data: string }).data);
const asked = (method: string) => fake.calls.filter((c) => c.method === method);

async function refusal(work: Promise<unknown>): Promise<RelayRefused> {
  const error = await work.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(RelayRefused);
  return error as RelayRefused;
}

describe("the relay's terminals", () => {
  it("opens a shell and passes its output, its keystrokes, its size and its end", async () => {
    const { chat, sent } = await start();
    expect(await chat.apply({ type: "terminal_open", cols: 80, rows: 24 })).toMatchObject({ terminal_id: "t1" });
    await chat.apply({ type: "terminal_input", terminal_id: "t1", data: "ls\r" });
    await chat.apply({ type: "terminal_resize", terminal_id: "t1", cols: 100, rows: 30 });
    print("t1", "README.md");
    await until(() => printed(sent).length === 1);
    fake.broadcast({ type: "push_notification", channel: "terminal_exited", payload: { terminal_id: "t1", exit_code: 0 } });
    await until(() => sent.some((e) => e.channel === "terminal_exited"));
    expect(asked("terminal_open")[0].args).toEqual({ cols: 80, rows: 24 });
    expect(asked("terminal_input")[0].args).toEqual({ terminal_id: "t1", data: "ls\r" });
    expect(asked("terminal_resize")[0].args).toEqual({ terminal_id: "t1", cols: 100, rows: 30 });
    expect(await chat.apply({ type: "terminal_list" })).toMatchObject({ terminals: [{ terminal_id: "t1" }] });
  });

  it("never sends the output of a terminal the page did not open", async () => {
    const { chat, sent } = await start();
    await chat.apply({ type: "get_workspace_access" });
    print("t9", "someone else's secret");
    await chat.apply({ type: "terminal_open", cols: 80, rows: 24 });
    print("t9", "another secret");
    print("t1", "mine");
    await until(() => printed(sent).length > 0);
    await quiet();
    expect(printed(sent)).toEqual(["mine"]);
  });

  it("holds what a new shell prints before igni answers, and drops what others print meanwhile", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { chat, sent } = await start({}, { terminal_open: () => new Promise((resolve) => (answer = resolve)) });
    const opening = chat.apply({ type: "terminal_open", cols: 80, rows: 24 });
    await until(() => asked("terminal_open").length === 1);
    print("t9", "someone else's secret");
    print("t1", "$ ");
    await quiet();
    expect(printed(sent)).toEqual([]);
    answer({ terminal_id: "t1", ...SHELL });
    await opening;
    await until(() => printed(sent).length === 1);
    print("t9", "again");
    await quiet();
    expect(printed(sent)).toEqual(["$ "]);
  });

  it("does not send twice what an attach answers as scrollback", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { chat, sent } = await start({}, { terminal_attach: () => new Promise((resolve) => (answer = resolve)) });
    await chat.apply({ type: "terminal_open", cols: 80, rows: 24 });
    const attaching = chat.apply({ type: "terminal_attach", terminal_id: "t1" });
    await until(() => asked("terminal_attach").length === 1);
    print("t1", "in the scrollback");
    await quiet();
    answer({ terminal_id: "t1", ...SHELL, scrollback: "in the scrollback" });
    expect(await attaching).toMatchObject({ scrollback: "in the scrollback" });
    print("t1", "after");
    await until(() => printed(sent).length > 0);
    await quiet();
    expect(printed(sent)).toEqual(["after"]);
  });

  it("does not send scrollback twice while another shell is being opened", async () => {
    let attached: (value: unknown) => void = () => undefined;
    let opened: (value: unknown) => void = () => undefined;
    const { chat, sent } = await start({}, {
      terminal_attach: () => new Promise((resolve) => (attached = resolve)),
      terminal_open: () => new Promise((resolve) => (opened = resolve)),
    });
    const opening = chat.apply({ type: "terminal_open", cols: 80, rows: 24 });
    const attaching = chat.apply({ type: "terminal_attach", terminal_id: "t5" });
    await until(() => asked("terminal_attach").length === 1 && asked("terminal_open").length === 1);
    print("t5", "old");
    print("t6", "new");
    await quiet();
    attached({ terminal_id: "t5", ...SHELL, scrollback: "old" });
    await attaching;
    opened({ terminal_id: "t6", ...SHELL });
    await opening;
    await until(() => printed(sent).length > 0);
    await quiet();
    expect(printed(sent)).toEqual(["new"]);
  });

  it("keeps the terminal through an igni that was not ready at first", async () => {
    let tries = 0;
    const { chat, sent } = await start({}, {
      terminal_open: () =>
        ++tries === 1 ? { error: "igni is starting", code: "not_ready" } : { terminal_id: "t1", ...SHELL },
    });
    await chat.apply({ type: "terminal_open", cols: 80, rows: 24 });
    print("t1", "hello");
    await until(() => printed(sent).length === 1);
  });

  it("stops sending a thread's output once the page is in another", async () => {
    const { session, sent } = await start();
    const chat = relay(session, { send: (event) => void sent.push(event) }, { sessions: igni!.sessions });
    await chat.apply({ type: "terminal_open", cols: 80, rows: 24 });
    print("t1", "here");
    await until(() => printed(sent).length === 1);
    await chat.apply({ type: "new_thread" });
    print("t1", "left behind");
    await quiet();
    expect(printed(sent)).toEqual(["here"]);
  });

  it("says the chat is in another thread, once it is, to a page that used the workspace", async () => {
    const { session, sent } = await start();
    const entered = () => sent.filter((e) => e.type === "workspace_entered").map((e) => e.session_id);
    const chat = relay(session, { send: (event) => void sent.push(event) }, { sessions: igni!.sessions });
    await chat.apply({ type: "new_thread" });
    expect(entered()).toEqual([]);
    await chat.apply({ type: "get_workspace_access" });
    await chat.apply({ type: "new_thread" });
    expect(entered()).toEqual([chat.current.id]);
    await chat.apply({ type: "open_thread", session_id: "s-9" });
    expect(entered()).toEqual([expect.any(String), "s-9"]);
  });

  it("keeps the terminals of a thread the page could not leave", async () => {
    const { session, sent } = await start();
    const sessions = { open: async () => Promise.reject(new Error("no such thread")) };
    const chat = relay(session, { send: (event) => void sent.push(event) }, { sessions: sessions as never });
    await chat.apply({ type: "terminal_open", cols: 80, rows: 24 });
    await expect(chat.apply({ type: "open_thread", session_id: "gone" })).rejects.toThrow("no such thread");
    print("t1", "still here");
    await until(() => printed(sent).length === 1);
    expect(sent.some((e) => e.type === "workspace_entered")).toBe(false);
  });

  it("opens no shell for a page that went to another thread while the host was asked", async () => {
    const { session } = await start();
    let allow: (yes: boolean) => void = () => undefined;
    const mayUseTerminal = () => new Promise<boolean>((resolve) => (allow = resolve));
    const chat = relay(session, { send: () => undefined }, { sessions: igni!.sessions, mayUseTerminal });
    const opening = refusal(chat.apply({ type: "terminal_open", cols: 80, rows: 24 }));
    await chat.apply({ type: "new_thread" });
    allow(true);
    expect((await opening).code).toBe("not_found");
    expect(asked("terminal_open")).toEqual([]);
  });

  it("sends nothing after it was closed, and leaves the shell running", async () => {
    const { chat, sent } = await start();
    await chat.apply({ type: "terminal_open", cols: 80, rows: 24 });
    chat.close();
    print("t1", "late");
    await quiet();
    expect(printed(sent)).toEqual([]);
    expect(asked("terminal_close")).toEqual([]);
  });

  it("says the connection dropped and came back, and waits to be attached again", async () => {
    const { chat, sent } = await start();
    await chat.apply({ type: "terminal_open", cols: 80, rows: 24 });
    fake.move();
    await until(() => sent.some((e) => e.type === "workspace_connection"));
    expect(sent.filter((e) => e.type === "workspace_connection").at(-1)).toMatchObject({ connected: true });
    print("t1", "to nobody yet");
    fake.broadcast({ type: "push_notification", channel: "files_changed", payload: {} });
    await until(() => sent.some((e) => e.channel === "files_changed"));
    expect(printed(sent)).toEqual([]);
    await chat.apply({ type: "terminal_attach", terminal_id: "t1" });
    print("t1", "again");
    await until(() => printed(sent).length === 1);
  });

  it("gives igni's refusal in its words, with its code", async () => {
    const { chat } = await start({}, {
      terminal_attach: { error: "terminal_attach: no terminal 't9' is open in this chat", code: "not_found" },
    });
    const error = await refusal(chat.apply({ type: "terminal_attach", terminal_id: "t9" }));
    expect(error.message).toBe("no terminal 't9' is open in this chat");
    expect(error.code).toBe("not_found");
  });
});

describe("who may use the workspace through a relay", () => {
  const everything = [
    { type: "terminal_open", cols: 80, rows: 24 },
    { type: "terminal_list" },
    { type: "terminal_attach", terminal_id: "t1" },
    { type: "terminal_input", terminal_id: "t1", data: "x" },
    { type: "terminal_resize", terminal_id: "t1", cols: 80, rows: 24 },
    { type: "list_files" },
    { type: "read_file", path: "README.md" },
    { type: "read_file_bytes", path: "a.png" },
  ] as const;
  const closed = async (chat: Awaited<ReturnType<typeof start>>["chat"]) => {
    expect(await chat.apply({ type: "get_workspace_access" })).toEqual({ terminal: false, files: false });
    fake.calls.length = 0;
    for (const command of everything) {
      expect((await refusal(chat.apply(command))).code).toBe("refused");
    }
    // Nothing of it reached igni but the question whether it may.
    expect(fake.calls.map((c) => c.method).filter((m) => m !== "get_workspace_access")).toEqual([]);
  };

  it("opens both in a cloud VM whose profile does, with nothing said by the host", async () => {
    const { chat } = await start();
    expect(await chat.apply({ type: "get_workspace_access" })).toEqual({ terminal: true, files: true });
    for (const command of everything) await chat.apply(command);
  });

  it("opens neither on an igni outside a cloud VM until the host says so", async () => {
    const { chat } = await start({}, { get_workspace_access: { ...VM, vm: false } });
    await closed(chat);
  });

  it("opens both outside a cloud VM when the host says so", async () => {
    const { chat } = await start(
      { mayUseTerminal: () => true, mayReadFiles: () => true },
      { get_workspace_access: { ...VM, vm: false } },
    );
    expect(await chat.apply({ type: "get_workspace_access" })).toEqual({ terminal: true, files: true });
  });

  it("lets the host narrow what igni opens", async () => {
    const { chat } = await start({ mayUseTerminal: () => false, mayReadFiles: () => false });
    await closed(chat);
  });

  it("never opens what igni keeps shut, whatever the host says", async () => {
    const { chat } = await start(
      { mayUseTerminal: () => true, mayReadFiles: () => true },
      { get_workspace_access: { terminal: false, files: false, vm: true } },
    );
    await closed(chat);
  });

  it("keeps an igni too old to say shut until the host opens it", async () => {
    await closed((await start({}, OLD)).chat);
    await igni?.close();
    fake.close();
    const { chat } = await start({ mayUseTerminal: () => true }, OLD);
    expect(await chat.apply({ type: "get_workspace_access" })).toEqual({ terminal: true, files: false });
  });

  it("offers no terminal of an older igni to a connection that is not its window", async () => {
    const { chat } = await start({ mayUseTerminal: () => true, mayReadFiles: () => true }, OLD, "approver");
    expect(await chat.apply({ type: "get_workspace_access" })).toEqual({ terminal: false, files: true });
    expect((await refusal(chat.apply({ type: "terminal_open", cols: 80, rows: 24 }))).code).toBe("refused");
  });

  it("asks igni again when it says it changed, and tells the page", async () => {
    const { chat, sent } = await start();
    expect(await chat.apply({ type: "get_workspace_access" })).toEqual({ terminal: true, files: true });
    fake.answers.get_workspace_access = { terminal: false, files: true, vm: true } as never;
    fake.broadcast({ type: "push_notification", channel: "workspace_access_changed", payload: {} });
    await until(() => sent.some((e) => e.channel === "workspace_access_changed"));
    expect(await chat.apply({ type: "get_workspace_access" })).toEqual({ terminal: false, files: true });
  });

  it("asks again after a question igni failed to answer", async () => {
    const { chat } = await start({}, { get_workspace_access: { error: "busy", code: "failed" } });
    await refusal(chat.apply({ type: "terminal_open", cols: 80, rows: 24 }));
    fake.answers.get_workspace_access = VM as never;
    expect(await chat.apply({ type: "get_workspace_access" })).toEqual({ terminal: true, files: true });
  });

  it("closes a terminal even where opening one is refused", async () => {
    const { chat } = await start({ mayUseTerminal: () => false });
    expect(await chat.apply({ type: "terminal_close", terminal_id: "t1" })).toEqual({ terminal_id: "t1" });
  });
});

describe("a socket that drops", () => {
  const states = (sent: Sent[]) => sent.filter((e) => e.type === "workspace_connection").map((e) => e.connected);

  it("tells the page it went and came back, and sends output again once attached", async () => {
    const { chat, sent } = await start({}, {}, "fleet");
    await chat.apply({ type: "terminal_open", cols: 80, rows: 24 });
    fake.dropSockets();
    await until(() => states(sent).length === 2);
    expect(states(sent)).toEqual([false, true]);
    print("t1", "to nobody yet");
    await chat.apply({ type: "terminal_attach", terminal_id: "t1" });
    print("t1", "again");
    await until(() => printed(sent).length > 0);
    expect(printed(sent)).toEqual(["again"]);
  });

  it("tells the page it went when it does not open again", async () => {
    const { chat, sent } = await start();
    await chat.apply({ type: "terminal_open", cols: 80, rows: 24 });
    fake.dropSockets();
    await until(() => states(sent).length === 1);
    expect(states(sent)).toEqual([false]);
  });
});

describe("the relay's files", () => {
  it("lists and reads them", async () => {
    const { chat } = await start();
    expect(await chat.apply({ type: "list_files" })).toMatchObject({ matches: ["README.md"], total: 1 });
    expect(asked("complete_files")[0].args).toEqual({ limit: 4000, query: "" });
    expect(await chat.apply({ type: "read_file", path: "README.md" })).toMatchObject({ contents: "# Hi" });
    expect(await chat.apply({ type: "read_file_bytes", path: "a.png" })).toMatchObject({ media_type: "image/png" });
  });

  it.each([
    "~/.igni/credentials.json",
    "~root/x",
    "/home/igni/.igni/credentials.json",
    "../.igni/credentials.json",
    "docs/../../.igni/credentials.json",
    "docs/..",
    "..\\.igni\\credentials.json",
    "\\\\server\\share",
    "C:\\Users\\x",
    "c:x",
    undefined,
    ["README.md"],
  ])("never asks igni for %j, outside the project", async (path) => {
    const { chat } = await start();
    for (const type of ["read_file", "read_file_bytes"] as const) {
      const error = await refusal(chat.apply({ type, path: path as string }));
      expect(error.message).toBe("Only the project's files can be opened here.");
      expect(error.code).toBe("refused");
    }
    expect(asked("read_file")).toEqual([]);
    expect(asked("read_file_bytes")).toEqual([]);
  });

  it.each(["a..b/c.md", "...", "attachments/~notes.md", ".github/ci.yml"])("reads %j, an ordinary name", async (path) => {
    const { chat } = await start();
    await chat.apply({ type: "read_file", path });
    expect(asked("read_file")[0].args).toMatchObject({ path });
  });

  it("says why igni could not read one", async () => {
    const { chat } = await start({}, { read_file: { path: "x", contents: "", size: 0, error: "outside the project" } });
    expect((await refusal(chat.apply({ type: "read_file", path: "x" }))).message).toBe("outside the project");
  });

  it("tells the page the files changed", async () => {
    const { chat, sent } = await start();
    await chat.apply({ type: "get_workspace_access" });
    fake.broadcast({ type: "push_notification", channel: "files_changed", payload: {} });
    await until(() => sent.some((e) => e.channel === "files_changed"));
  });
});
