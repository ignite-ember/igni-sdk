// @vitest-environment jsdom
/**
 * The files screen against a stand-in for the host's transport: the navigator,
 * the open files, what follows igni live, a download, uploads, the narrow
 * form, and what a host turns off.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceAccess, WorkspaceEvent } from "../screens/workspace.js";
import { Files, saveBytes, type FilesProps } from "./Files.js";
import { sessionOf } from "./filesSession.js";
import type { FilesTransport, TextFile, WorkspaceFiles } from "./transport.js";
import { FRESH_DEBOUNCE_MS } from "./useProject.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

const PATHS = ["README.md", "src/app.ts", "src/lib/util.ts", "logo.png", "data.zip", "Notes.txt", "blob.dat2"];

function fake(overrides: Partial<FilesTransport> = {}): FilesTransport {
  return {
    list: vi.fn(async (): Promise<WorkspaceFiles> => ({ paths: PATHS, total: PATHS.length })),
    readText: vi.fn(async (path: string): Promise<TextFile> => {
      if (path === "README.md") return { contents: "# Hello\n\n[util](src/lib/util.ts)", size: 14 };
      if (path === "blob.dat2") return { contents: "a\u0000b", size: 3 };
      return { contents: `// ${path}`, size: 10 };
    }),
    readBytes: vi.fn(async () => ({ data: btoa("png!"), mediaType: "image/png", size: 4 })),
    upload: vi.fn(async (file: File) => ({ path: `attachments/${file.name}`, size: file.size })),
    ...overrides,
  };
}

/** A transport whose igni can speak. */
function live(overrides: Partial<FilesTransport> = {}) {
  const listeners = new Set<(event: WorkspaceEvent) => void>();
  const transport = fake({
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ...overrides,
  });
  const say = (event: WorkspaceEvent) => act(() => listeners.forEach((listener) => listener(event)));
  const push = (channel: string) => say({ type: "push_notification", channel, payload: {} } as WorkspaceEvent);
  return { transport, listeners, say, push };
}

const show = (transport: FilesTransport, props: Partial<FilesProps> = {}) =>
  render(<Files transport={transport} layout="full" {...props} />);
const row = (name: string) => within(screen.getByRole("navigation")).getByRole("button", { name });
const rowSoon = async (name: string) => within(await screen.findByRole("navigation")).findByRole("button", { name });
const search = () => screen.getByLabelText<HTMLInputElement>("Search files…");
const button = (name: string) => screen.getByRole("button", { name });
const tabs = () => screen.queryAllByRole("tab").map((tab) => tab.textContent);
const step = (name: string) => within(screen.getByRole("list", { name: "Folder" })).getByRole("button", { name });
const way = () => {
  const list = screen.queryByRole("list", { name: "Folder" });
  return list ? within(list).getAllByRole("button").map((b) => b.textContent) : [];
};
const settle = () => act(async () => new Promise((r) => setTimeout(r, FRESH_DEBOUNCE_MS + 30)));

describe("the navigator", () => {
  it("walks into folders and back by the path above them, the keyboard following", async () => {
    show(fake());
    fireEvent.click(await rowSoon("src"));
    expect(document.activeElement).toBe(row("lib"));
    fireEvent.click(row("lib"));
    expect(document.activeElement).toBe(row("util.ts"));
    expect(way()).toEqual(["Project", "src", "lib"]);
    expect(step("lib").getAttribute("aria-current")).toBe("location");
    fireEvent.click(step("src"));
    // The folder just left is where the keyboard is.
    expect(document.activeElement).toBe(row("lib"));
    fireEvent.click(step("Project"));
    expect(document.activeElement).toBe(row("src"));
    expect(way()).toEqual(["Project"]);
  });

  it("slides the way it was walked, and a list found by searching just appears", async () => {
    const { container } = show(fake());
    fireEvent.click(await rowSoon("src"));
    const slid = () => container.querySelector<HTMLElement>(".igni-files-list")?.dataset.enter;
    expect(slid()).toBe("forward");
    fireEvent.click(step("Project"));
    expect(slid()).toBe("back");
    fireEvent.change(search(), { target: { value: "util" } });
    expect(slid()).toBeUndefined();
  });

  it("is walked with the arrow keys, from the search box and back to it", async () => {
    show(fake());
    await rowSoon("src");
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    search().focus();
    press("ArrowDown");
    expect(document.activeElement).toBe(row("src"));
    press("ArrowRight");
    expect(document.activeElement).toBe(row("lib"));
    press("ArrowDown");
    expect(document.activeElement).toBe(row("app.ts"));
    press("ArrowDown");
    expect(document.activeElement).toBe(row("app.ts"));
    press("Home");
    expect(document.activeElement).toBe(row("lib"));
    press("End");
    expect(document.activeElement).toBe(row("app.ts"));
    press("ArrowLeft");
    expect(document.activeElement).toBe(row("src"));
    press("ArrowUp");
    expect(document.activeElement).toBe(search());
  });

  it("finds files anywhere, each with its folder, and says how many", async () => {
    show(fake());
    await rowSoon("src");
    fireEvent.change(search(), { target: { value: "util" } });
    expect(within(screen.getByRole("button", { name: /util\.ts/ })).getByText("src/lib")).toBeTruthy();
    expect(screen.getByText("1 file")).toBeTruthy();
    expect(way()).toEqual([]);
    fireEvent.change(search(), { target: { value: "nothing-here" } });
    expect(screen.getByText("No files match.")).toBeTruthy();
    fireEvent.click(button("Clear search"));
    expect(search().value).toBe("");
    expect(document.activeElement).toBe(search());
  });

  it("opens the first row on Enter, and Escape empties the box before it reaches the panel", async () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={onKeyDown}>
        <Files transport={fake()} layout="full" />
      </div>,
    );
    await rowSoon("src");
    fireEvent.change(search(), { target: { value: "util" } });
    fireEvent.keyDown(search(), { key: "Escape" });
    expect(search().value).toBe("");
    expect(onKeyDown).not.toHaveBeenCalled();
    fireEvent.keyDown(search(), { key: "Escape" });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    fireEvent.change(search(), { target: { value: "util" } });
    // The Enter that ends a word being composed is not one that opens.
    fireEvent.keyDown(search(), { key: "Enter", isComposing: true });
    expect(tabs()).toEqual([]);
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(await screen.findByRole("tab", { name: /util\.ts/ })).toBeTruthy();
  });

  it("lists folders no file lives in, and says one is empty", async () => {
    show(fake({ list: async () => ({ paths: ["a.md"], total: 1, folders: ["made"] }) }));
    fireEvent.click(await rowSoon("made"));
    expect(screen.getByText("This folder is empty.")).toBeTruthy();
  });

  it("says the project has no files, that the list was cut, and why it failed", async () => {
    const { unmount } = show(fake({ list: async () => ({ paths: [], total: 0 }) }));
    expect(await screen.findAllByText("No files here yet.")).toHaveLength(2);
    unmount();
    const cut = show(fake({ list: async () => ({ paths: PATHS, total: 9000 }) }));
    expect(await screen.findByText(/Showing 7 of 9,000 files/)).toBeTruthy();
    cut.unmount();
    show(fake({ list: async () => Promise.reject(new Error("no vm")) }));
    expect((await screen.findByRole("alert")).textContent).toBe("no vm");
    expect(screen.queryByText("No files here yet.")).toBeNull();
  });
});

describe("open files", () => {
  it("opens each file in a tab, marks its row, and closes back to its neighbour", async () => {
    show(fake());
    fireEvent.click(await rowSoon("Notes.txt"));
    expect((await screen.findByRole("tabpanel", { name: "Notes.txt" })).textContent).toContain("// Notes.txt");
    fireEvent.click(row("README.md"));
    expect(await screen.findByRole("heading", { name: "Hello" })).toBeTruthy();
    expect(tabs()).toEqual(["Notes.txt", "README.md"]);
    expect(row("README.md").getAttribute("aria-current")).toBe("true");
    expect(row("Notes.txt").getAttribute("aria-current")).toBeNull();
    fireEvent.click(button("Close README.md"));
    expect((await screen.findByRole("tabpanel", { name: "Notes.txt" })).textContent).toContain("// Notes.txt");
    fireEvent.click(button("Close Notes.txt"));
    expect(screen.getByText("Pick a file to read it.")).toBeTruthy();
    expect(tabs()).toEqual([]);
  });

  it("tells two files of one name apart by their folders", async () => {
    show(fake({ list: async () => ({ paths: ["index.ts", "src/index.ts", "a.md"], total: 3 }) }));
    fireEvent.click(await rowSoon("index.ts"));
    fireEvent.click(row("src"));
    fireEvent.click(row("index.ts"));
    fireEvent.click(step("Project"));
    fireEvent.click(row("a.md"));
    expect(tabs()).toEqual(["index.tsProject", "index.tssrc", "a.md"]);
  });

  it("reads a file again on Try again", async () => {
    const readText = vi.fn<FilesTransport["readText"]>().mockRejectedValueOnce(new Error("timed out"));
    readText.mockResolvedValue({ contents: "back", size: 4 });
    show(fake({ readText }));
    fireEvent.click(await rowSoon("Notes.txt"));
    await screen.findByText("timed out");
    fireEvent.click(button("Try again"));
    expect(await screen.findByText("back")).toBeTruthy();
  });

  it("follows a link to another file, with the navigator beside it", async () => {
    show(fake());
    fireEvent.click(await rowSoon("README.md"));
    fireEvent.click(await screen.findByRole("link", { name: "util" }));
    expect(await screen.findByRole("tabpanel", { name: "util.ts" })).toBeTruthy();
    expect(row("util.ts").getAttribute("aria-current")).toBe("true");
  });

  it("draws an image from its bytes, and no preview for binaries, whose text is never asked for", async () => {
    const transport = fake();
    show(transport);
    fireEvent.click(await rowSoon("logo.png"));
    const img = await screen.findByRole<HTMLImageElement>("img", { name: "logo.png" });
    expect(img.src).toBe(`data:image/png;base64,${btoa("png!")}`);
    for (const name of ["data.zip", "blob.dat2"]) {
      fireEvent.click(row(name));
      expect(await screen.findByText("No preview for this kind of file.")).toBeTruthy();
    }
    expect(transport.readText).not.toHaveBeenCalledWith("data.zip");
  });

  it("shows why a file could not be read, and keeps only the latest pick", async () => {
    let slow: (f: TextFile) => void = () => undefined;
    show(
      fake({
        readText: (path) => (path === "Notes.txt" ? new Promise<TextFile>((r) => (slow = r)) : Promise.reject(new Error("too big"))),
      }),
    );
    fireEvent.click(await rowSoon("Notes.txt"));
    fireEvent.click(row("README.md"));
    expect((await screen.findByRole("alert")).textContent).toBe("too big");
    await act(async () => slow({ contents: "late", size: 4 }));
    expect(screen.queryByText("late")).toBeNull();
  });

  it("switches Markdown to its source and back, and remembers which", async () => {
    const transport = fake();
    const { unmount } = show(transport);
    fireEvent.click(await rowSoon("README.md"));
    await screen.findByRole("heading", { name: "Hello" });
    fireEvent.click(button("Source"));
    expect(screen.queryByRole("heading", { name: "Hello" })).toBeNull();
    unmount();
    show(transport);
    // The same transport: what was open is open still.
    expect(await screen.findByRole("button", { name: "Preview" })).toBeTruthy();
    expect(tabs()).toEqual(["README.md"]);
  });

  it("hides the navigator, moves it, and breaks lines or not, from the menu", async () => {
    const { container } = show(fake());
    fireEvent.click(await rowSoon("Notes.txt"));
    await screen.findByText(/\/\/ Notes\.txt/);
    fireEvent.click(button("View options"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Word wrap" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /File tree position/ }));
    expect(container.querySelector(".igni-files-code")?.getAttribute("data-wrap")).toBe("off");
    expect(container.querySelector(".igni-files-layout")?.getAttribute("data-side")).toBe("left");
    fireEvent.click(screen.getByRole("menuitem", { name: /Hide file tree/ }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    // The way to a file brings it back, with the cursor in the box.
    fireEvent.click(button("View options"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Go to file/ }));
    expect(document.activeElement).toBe(search());
  });

  it("closes only the menu on Escape, and on a press elsewhere", async () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={onKeyDown}>
        <Files transport={fake()} layout="full" />
      </div>,
    );
    await rowSoon("src");
    fireEvent.click(button("View options"));
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button("View options"));
    expect(onKeyDown.mock.calls.filter(([e]) => e.key === "Escape")).toHaveLength(0);
    fireEvent.click(button("View options"));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("the shortcuts", () => {
  it("answer in the screen, and leave the host's page its keys", async () => {
    show(fake());
    await rowSoon("src");
    const press = (el: Element, init: object) => !fireEvent.keyDown(el, { ctrlKey: true, ...init });
    expect(press(search(), { key: "Y", shiftKey: true })).toBe(true);
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(press(button("View options"), { key: "p" })).toBe(true);
    expect(document.activeElement).toBe(search());
    expect(press(document.body, { key: "p" })).toBe(false);
    expect(press(search(), { key: "p", shiftKey: true })).toBe(false);
    expect(press(search(), { key: "p", altKey: true })).toBe(false);
  });
});

describe("live", () => {
  it("reads the list and the shown file again on files_changed, once for a burst", async () => {
    let now = "one";
    const { transport, push } = live({ readText: vi.fn(async () => ({ contents: now, size: 3 })) });
    show(transport);
    fireEvent.click(await rowSoon("Notes.txt"));
    await screen.findByText("one");
    now = "two";
    vi.mocked(transport.list).mockResolvedValue({ paths: [...PATHS, "new.md"], total: 8 });
    push("files_changed");
    push("files_changed");
    await settle();
    expect(row("new.md")).toBeTruthy();
    expect(screen.getByText("two")).toBeTruthy();
    expect(transport.list).toHaveBeenCalledTimes(2);
    push("terminal_output");
    await settle();
    expect(transport.list).toHaveBeenCalledTimes(2);
  });

  it("reads again when the way to igni is back, and not when it goes", async () => {
    const { transport, say } = live();
    show(transport);
    await rowSoon("src");
    say({ type: "workspace_connection", connected: false } as WorkspaceEvent);
    await settle();
    expect(transport.list).toHaveBeenCalledTimes(1);
    say({ type: "workspace_connection", connected: true } as WorkspaceEvent);
    await settle();
    expect(transport.list).toHaveBeenCalledTimes(2);
    say({ type: "workspace_entered" });
    await settle();
    expect(transport.list).toHaveBeenCalledTimes(3);
  });

  it("keeps what is shown when reading it again fails, and says the list did", async () => {
    const { transport, push } = live();
    show(transport);
    fireEvent.click(await rowSoon("Notes.txt"));
    await screen.findByText(/\/\/ Notes\.txt/);
    vi.mocked(transport.readText).mockRejectedValue(new Error("gone"));
    vi.mocked(transport.list).mockRejectedValue(new Error("no vm"));
    push("files_changed");
    await settle();
    expect(screen.getByText(/\/\/ Notes\.txt/)).toBeTruthy();
    expect(row("src")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("no vm");
  });

  it("reads again on Refresh, and lets go of igni as it leaves", async () => {
    const { transport, listeners } = live();
    const { unmount } = show(transport);
    await rowSoon("src");
    fireEvent.click(button("Refresh"));
    await waitFor(() => expect(transport.list).toHaveBeenCalledTimes(2));
    unmount();
    expect(listeners.size).toBe(0);
  });
});

describe("where files are not open", () => {
  const closed = vi.fn(async (): Promise<WorkspaceAccess> => ({ terminal: true, files: false }));

  beforeEach(() => closed.mockClear());

  it("says so, asks for nothing and offers nothing", async () => {
    const transport = fake({ access: closed });
    show(transport);
    expect(await screen.findByText("Not available here")).toBeTruthy();
    expect(transport.list).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("closes while a file is shown, and opens again with it", async () => {
    let files = true;
    const { transport, push } = live({ access: async () => ({ terminal: false, files }) });
    show(transport);
    fireEvent.click(await rowSoon("Notes.txt"));
    await screen.findByText(/\/\/ Notes\.txt/);
    files = false;
    push("workspace_access_changed");
    expect(await screen.findByText("Not available here")).toBeTruthy();
    expect(screen.queryByText(/\/\/ Notes\.txt/)).toBeNull();
    const asked = vi.mocked(transport.list).mock.calls.length;
    push("files_changed");
    await settle();
    expect(transport.list).toHaveBeenCalledTimes(asked);
    files = true;
    push("workspace_access_changed");
    expect(await screen.findByText(/\/\/ Notes\.txt/)).toBeTruthy();
  });

  it("does not read a file left open before", async () => {
    const transport = fake({ access: closed });
    sessionOf(transport).open("Notes.txt");
    show(transport);
    await screen.findByText("Not available here");
    expect(transport.readText).not.toHaveBeenCalled();
  });

  it("does not take an answer without the word for a yes, and can ask again after a failure", async () => {
    const access = vi.fn<() => Promise<WorkspaceAccess>>().mockRejectedValueOnce(new Error("no way through"));
    access.mockResolvedValue({} as WorkspaceAccess);
    const transport = fake({ access });
    show(transport);
    expect((await screen.findByRole("alert")).textContent).toBe("no way through");
    fireEvent.click(button("Try again"));
    expect(await screen.findByText("Not available here")).toBeTruthy();
    expect(transport.list).not.toHaveBeenCalled();
  });
});

describe("download and upload", () => {
  it("saves a file's bytes under its name", async () => {
    const created = vi.fn((_: Blob) => "blob:x");
    const revoked = vi.fn();
    const saved: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download);
    });
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked });
    try {
      const transport = fake();
      show(transport);
      fireEvent.click(await rowSoon("Notes.txt"));
      fireEvent.click(await screen.findByRole("button", { name: "Download" }));
      await waitFor(() => expect(saved).toEqual(["Notes.txt"]));
      expect(transport.readBytes).toHaveBeenCalledWith("Notes.txt");
      expect(created.mock.calls[0][0]).toMatchObject({ type: "image/png", size: 4 });
      await waitFor(() => expect(revoked).toHaveBeenCalledWith("blob:x"));
    } finally {
      click.mockRestore();
    }
  });

  it("says why a download failed, and saves nothing without object URLs", async () => {
    show(fake({ readBytes: async () => Promise.reject(new Error("denied")) }));
    fireEvent.click(await rowSoon("Notes.txt"));
    fireEvent.click(await screen.findByRole("button", { name: "Download" }));
    expect((await screen.findByRole("alert")).textContent).toBe("denied");
    const kept = URL.createObjectURL;
    Object.assign(URL, { createObjectURL: undefined });
    try {
      expect(() => saveBytes("a", { data: "", mediaType: "", size: 0 })).not.toThrow();
    } finally {
      Object.assign(URL, { createObjectURL: kept });
    }
  });

  it("uploads each picked file, tells the host where, and names the one that failed", async () => {
    const transport = fake({
      upload: vi.fn(async (file: File) =>
        file.name === "x.bin" ? Promise.reject(new Error("full")) : { path: `attachments/${file.name}`, size: 1 },
      ),
    });
    const onUploaded = vi.fn();
    show(transport, { onUploaded });
    await rowSoon("src");
    fireEvent.change(screen.getByLabelText("Files to upload"), {
      target: { files: [new File(["x"], "x.bin"), new File(["hi"], "hi.txt")] },
    });
    expect((await screen.findByRole("alert")).textContent).toBe("x.bin: full");
    expect(onUploaded.mock.calls).toEqual([["attachments/hi.txt"]]);
    expect(screen.getByText(/^Uploaded hi\.txt for this session/)).toBeTruthy();
    expect(transport.list).toHaveBeenCalledTimes(2);
  });

  it("takes its note away by itself, and an error only when it is dismissed", async () => {
    const upload = vi.fn(async (file: File) =>
      file.name === "x.bin" ? Promise.reject(new Error("full")) : { path: file.name, size: 1 },
    );
    show(fake({ upload }));
    await rowSoon("src");
    vi.useFakeTimers();
    try {
      await act(async () => {
        fireEvent.change(screen.getByLabelText("Files to upload"), {
          target: { files: [new File(["x"], "x.bin"), new File(["hi"], "hi.txt")] },
        });
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(screen.getByText(/^Uploaded hi/)).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(4000));
      expect(screen.queryByText(/^Uploaded hi/)).toBeNull();
      expect(screen.getByRole("alert").textContent).toBe("x.bin: full");
      fireEvent.click(button("Dismiss"));
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("has no Upload when read-only or when the transport cannot upload", async () => {
    const { unmount } = show(fake(), { readOnly: true });
    await rowSoon("src");
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
    unmount();
    show(fake({ upload: undefined }));
    await rowSoon("src");
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
  });
});

describe("dropped files", () => {
  const dragged = (...files: File[]) => ({ dataTransfer: { types: ["Files"], files, dropEffect: "" } });
  const body = (container: HTMLElement) => container.querySelector(".igni-files-body")!;

  it("are uploaded, with the pane saying so while they hover", async () => {
    const transport = fake();
    const { container } = show(transport);
    await rowSoon("src");
    fireEvent.dragOver(body(container), dragged());
    expect(screen.getByText("Drop files to upload")).toBeTruthy();
    fireEvent.drop(body(container), dragged(new File(["hi"], "hi.txt")));
    expect(screen.queryByText("Drop files to upload")).toBeNull();
    expect(await screen.findByText(/^Uploaded hi\.txt for this session/)).toBeTruthy();
    expect(transport.upload).toHaveBeenCalledTimes(1);
  });

  it("are not taken where nothing may be uploaded", async () => {
    const transport = fake();
    const { container } = show(transport, { readOnly: true });
    await rowSoon("src");
    fireEvent.dragOver(body(container), dragged());
    expect(screen.queryByText("Drop files to upload")).toBeNull();
    fireEvent.drop(body(container), dragged(new File(["hi"], "hi.txt")));
    expect(transport.upload).not.toHaveBeenCalled();
  });
});

describe("the narrow form", () => {
  it("is the navigator or one file, the keyboard following, and the search kept on the way back", async () => {
    show(fake(), { layout: "compact" });
    await rowSoon("src");
    fireEvent.change(search(), { target: { value: "util" } });
    fireEvent.click(screen.getByRole("button", { name: /util\.ts/ }));
    const article = await screen.findByRole("article", { name: "util.ts" });
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.getByRole("heading", { name: "util.ts" })).toBeTruthy();
    expect(screen.getByText("src/lib")).toBeTruthy();
    expect(document.activeElement).toBe(article);
    fireEvent.click(button("Back to Files"));
    expect(search().value).toBe("util");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /util\.ts/ }));
  });

  it("shows one file with no tabs, and goes back to its folder after a link", async () => {
    show(fake(), { layout: "compact" });
    fireEvent.click(await rowSoon("README.md"));
    fireEvent.click(await screen.findByRole("link", { name: "util" }));
    await screen.findByRole("article", { name: "util.ts" });
    expect(tabs()).toEqual([]);
    fireEvent.click(button("Back to Files"));
    expect(document.activeElement).toBe(row("util.ts"));
  });

  it("keeps what can be done with a file in its menu", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    show(fake(), { layout: "compact" });
    fireEvent.click(await rowSoon("README.md"));
    await screen.findByRole("heading", { name: "Hello" });
    const pick = (name: string) => {
      fireEvent.click(button("View options"));
      fireEvent.click(screen.getByRole("menuitem", { name }));
    };
    pick("Source");
    expect(screen.queryByRole("heading", { name: "Hello" })).toBeNull();
    pick("Copy path");
    expect(writeText).toHaveBeenLastCalledWith("README.md");
    expect(await screen.findByText("Copied.")).toBeTruthy();
    pick("Copy contents");
    expect(writeText).toHaveBeenLastCalledWith("# Hello\n\n[util](src/lib/util.ts)");
  });

  it("slides between its sides, but not as it first appears", async () => {
    const { container } = show(fake(), { layout: "compact" });
    const side = () => container.querySelector(".igni-files-side")?.getAttribute("data-enter");
    fireEvent.click(await rowSoon("Notes.txt"));
    expect(side()).toBe("forward");
    fireEvent.click(button("Back to Files"));
    expect(side()).toBe("back");
    cleanup();
    const again = show(fake(), { layout: "compact" });
    await rowSoon("src");
    expect(again.container.querySelector(".igni-files-side")?.hasAttribute("data-enter")).toBe(false);
  });
});

describe("a host's choices", () => {
  it("leaves out each part it turns off", async () => {
    show(fake(), { features: { tabs: false, search: false, download: false, upload: false, refresh: false, options: false } });
    fireEvent.click(await rowSoon("Notes.txt"));
    expect(await screen.findByRole("article", { name: "Notes.txt" })).toBeTruthy();
    expect(tabs()).toEqual([]);
    expect(screen.queryByLabelText("Search files…")).toBeNull();
    for (const name of ["Download", "Upload", "Refresh", "View options", "Hide file tree"]) {
      expect(screen.queryByRole("button", { name }), name).toBeNull();
    }
    fireEvent.click(row("data.zip"));
    await screen.findByText("No preview for this kind of file.");
    expect(screen.queryByText("Download it to open it.")).toBeNull();
    const nav = screen.getByRole("navigation");
    expect(fireEvent.keyDown(nav, { key: "p", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(nav, { key: "Y", ctrlKey: true, shiftKey: true })).toBe(true);
  });

  it("keeps one file open without tabs", async () => {
    const transport = fake();
    show(transport, { features: { tabs: false } });
    fireEvent.click(await rowSoon("Notes.txt"));
    fireEvent.click(row("README.md"));
    await screen.findByRole("heading", { name: "Hello" });
    expect(sessionOf(transport).snapshot().tabs).toEqual(["README.md"]);
  });

  it("keeps the navigator in view without its controls, whatever was chosen before", async () => {
    localStorage.setItem("igni-chat-react:files", '{"treeOpen":false}');
    show(fake(), { features: { options: false } });
    expect(await rowSoon("src")).toBeTruthy();
  });

  it("takes its own words and heading", async () => {
    show(fake(), { title: "Documents", labels: { search: "Zoeken", upload: "Uploaden" } });
    await rowSoon("src");
    expect(screen.getByRole("heading", { name: "Documents" })).toBeTruthy();
    expect(screen.getByLabelText("Zoeken")).toBeTruthy();
    expect(button("Uploaden")).toBeTruthy();
    expect(button("Refresh")).toBeTruthy();
  });
});
