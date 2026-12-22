// @vitest-environment jsdom
/**
 * The files screen: folders from a flat list, search, previews by kind, a
 * download, uploads (and none when read-only), and the compact layout.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { browse, classify, find, looksBinary, parentDir } from "./fileModel.js";
import { Files, saveBytes } from "./Files.js";
import type { FilesTransport, TextFile } from "./transport.js";

afterEach(cleanup);

const PATHS = ["README.md", "src/app.ts", "src/lib/util.ts", "logo.png", "data.zip", "Notes.txt", "blob.dat2"];

function fake(overrides: Partial<FilesTransport> = {}): FilesTransport {
  return {
    list: vi.fn(async () => ({ paths: PATHS, total: PATHS.length })),
    readText: vi.fn(async (path: string): Promise<TextFile> => {
      if (path === "README.md") return { contents: "# Hello\n\nworld", size: 14 };
      if (path === "blob.dat2") return { contents: "a\u0000b", size: 3 };
      return { contents: `// ${path}`, size: 10 };
    }),
    readBytes: vi.fn(async () => ({ data: btoa("png!"), mediaType: "image/png", size: 4 })),
    upload: vi.fn(async (file: File) => ({ path: `attachments/${file.name}`, size: file.size })),
    ...overrides,
  };
}

describe("the file model", () => {
  it("tells kinds apart by name", () => {
    expect(classify("a/b.MD")).toBe("markdown");
    expect(classify("x.svg")).toBe("image");
    expect(classify("x.pdf")).toBe("binary");
    expect(classify("Makefile")).toBe("text");
    expect(looksBinary("a\u0000")).toBe(true);
    expect(looksBinary("ab")).toBe(false);
  });

  it("lists one folder's folders then files, and finds across all", () => {
    expect(browse(PATHS, "").map((e) => `${e.kind}:${e.name}`)).toEqual([
      "dir:src",
      "file:blob.dat2",
      "file:data.zip",
      "file:logo.png",
      "file:Notes.txt",
      "file:README.md",
    ]);
    expect(browse(PATHS, "src").map((e) => e.path)).toEqual(["src/lib", "src/app.ts"]);
    expect(browse(["src/"], "src")).toEqual([]);
    expect(find(PATHS, "UTIL").map((e) => e.path)).toEqual(["src/lib/util.ts"]);
    expect(find(PATHS, "  ")).toEqual([]);
    expect(find(PATHS, "s", 2)).toHaveLength(2);
    expect(parentDir("src/lib")).toBe("src");
    expect(parentDir("src")).toBe("");
  });
});

describe("<Files>", () => {
  it("browses into folders and back, and previews text", async () => {
    const transport = fake();
    render(<Files transport={transport} layout="full" />);
    fireEvent.click(await screen.findByRole("button", { name: "src/" }));
    expect(screen.getByRole("button", { name: "app.ts" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "app.ts" }));
    expect((await screen.findByRole("article", { name: "app.ts" })).textContent).toContain("// src/app.ts");
    fireEvent.click(screen.getByRole("button", { name: ".." }));
    expect(screen.getByRole("button", { name: "README.md" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "src/" }));
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    expect(screen.getByRole("button", { name: "logo.png" })).toBeTruthy();
  });

  it("follows the breadcrumbs back to a parent folder", async () => {
    render(<Files transport={fake()} layout="full" />);
    fireEvent.click(await screen.findByRole("button", { name: "src/" }));
    fireEvent.click(screen.getByRole("button", { name: "lib/" }));
    fireEvent.click(screen.getByRole("button", { name: "src" }));
    expect(screen.getByRole("button", { name: "lib/" })).toBeTruthy();
  });

  it("draws Markdown, an image from its bytes, and no preview for binaries", async () => {
    const transport = fake();
    render(<Files transport={transport} layout="full" />);
    fireEvent.click(await screen.findByRole("button", { name: "README.md" }));
    expect(await screen.findByRole("heading", { name: "Hello" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "logo.png" }));
    const img = (await screen.findByRole("img", { name: "logo.png" })) as HTMLImageElement;
    expect(img.src).toBe(`data:image/png;base64,${btoa("png!")}`);
    fireEvent.click(screen.getByRole("button", { name: "data.zip" }));
    expect(await screen.findByText(/No preview for this kind of file/)).toBeTruthy();
    expect(transport.readText).not.toHaveBeenCalledWith("data.zip");
    fireEvent.click(screen.getByRole("button", { name: "blob.dat2" }));
    expect(await screen.findByText(/No preview for this kind of file/)).toBeTruthy();
  });

  it("shows why a file could not be read, and keeps only the latest pick", async () => {
    let slow: (f: TextFile) => void = () => undefined;
    const transport = fake({
      readText: vi.fn((path: string) =>
        path === "Notes.txt" ? new Promise<TextFile>((r) => (slow = r)) : Promise.reject(new Error("too big")),
      ),
    });
    render(<Files transport={transport} layout="full" />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes.txt" }));
    fireEvent.click(screen.getByRole("button", { name: "README.md" }));
    expect((await screen.findByRole("alert")).textContent).toBe("too big");
    await act(async () => slow({ contents: "late", size: 4 }));
    expect(screen.queryByText("late")).toBeNull();
  });

  it("searches every path, with each hit's folder", async () => {
    render(<Files transport={fake()} layout="full" />);
    await screen.findByRole("button", { name: "src/" });
    fireEvent.change(screen.getByLabelText("Find a file"), { target: { value: "util" } });
    const hit = screen.getByRole("button", { name: /util\.ts/ });
    expect(within(hit).getByText("src/lib")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Find a file"), { target: { value: "nothing-here" } });
    expect(screen.getByText("No file matches.")).toBeTruthy();
  });

  it("downloads a file's bytes", async () => {
    const created = vi.fn(() => "blob:x");
    const revoked = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked });
    try {
      const transport = fake();
      render(<Files transport={transport} layout="full" />);
      fireEvent.click(await screen.findByRole("button", { name: "data.zip" }));
      fireEvent.click(await screen.findByRole("button", { name: "Download" }));
      await waitFor(() => expect(click).toHaveBeenCalled());
      expect(transport.readBytes).toHaveBeenCalledWith("data.zip");
      const blob = (created.mock.calls[0] as unknown[])[0] as Blob;
      expect(blob.type).toBe("image/png");
      expect(blob.size).toBe(4);
      await waitFor(() => expect(revoked).toHaveBeenCalledWith("blob:x"));
    } finally {
      click.mockRestore();
    }
  });

  it("says why a download failed, and saves nothing without object URLs", async () => {
    render(<Files transport={fake({ readBytes: vi.fn(async () => Promise.reject(new Error("denied"))) })} layout="full" />);
    fireEvent.click(await screen.findByRole("button", { name: "data.zip" }));
    fireEvent.click(await screen.findByRole("button", { name: "Download" }));
    expect((await screen.findByRole("alert")).textContent).toBe("denied");
    const saved = URL.createObjectURL;
    Object.assign(URL, { createObjectURL: undefined });
    try {
      expect(() => saveBytes("a", { data: "", mediaType: "", size: 0 })).not.toThrow();
    } finally {
      Object.assign(URL, { createObjectURL: saved });
    }
  });

  it("uploads each picked file and tells the host where it went", async () => {
    const transport = fake();
    const onUploaded = vi.fn();
    render(<Files transport={transport} layout="full" onUploaded={onUploaded} />);
    await screen.findByRole("button", { name: "src/" });
    const input = screen.getByLabelText("Files to upload") as HTMLInputElement;
    const file = new File(["hi"], "hi.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(onUploaded).toHaveBeenCalledWith("attachments/hi.txt"));
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(transport.list).toHaveBeenCalledTimes(2);
  });

  it("names the file an upload failed on", async () => {
    render(<Files transport={fake({ upload: vi.fn(async () => Promise.reject(new Error("full"))) })} layout="full" />);
    await screen.findByRole("button", { name: "src/" });
    fireEvent.change(screen.getByLabelText("Files to upload"), { target: { files: [new File(["x"], "x.bin")] } });
    expect((await screen.findByRole("alert")).textContent).toBe("x.bin: full");
  });

  it("has no Upload when read-only or when the transport cannot upload", async () => {
    const { unmount } = render(<Files transport={fake()} readOnly layout="full" />);
    await screen.findByRole("button", { name: "src/" });
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
    unmount();
    render(<Files transport={fake({ upload: undefined })} layout="full" />);
    await screen.findByRole("button", { name: "src/" });
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
  });

  it("says when the list was cut, and when listing fails", async () => {
    const { unmount } = render(<Files transport={fake({ list: vi.fn(async () => ({ paths: PATHS, total: 9000 })) })} layout="full" />);
    expect(await screen.findByText(/Showing 7 of 9000 files/)).toBeTruthy();
    unmount();
    render(<Files transport={fake({ list: vi.fn(async () => Promise.reject(new Error("no vm"))) })} layout="full" />);
    expect((await screen.findByRole("alert")).textContent).toBe("no vm");
  });

  it("is the list or one file when compact, with Back", async () => {
    render(<Files transport={fake()} layout="compact" />);
    fireEvent.click(await screen.findByRole("button", { name: "Notes.txt" }));
    expect(await screen.findByRole("article", { name: "Notes.txt" })).toBeTruthy();
    expect(screen.queryByLabelText("Find a file")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Find a file")).toBeTruthy();
  });

  it("re-reads the workspace on Refresh, and says an empty folder is empty", async () => {
    const transport = fake({ list: vi.fn(async () => ({ paths: [], total: 0 })) });
    render(<Files transport={transport} />);
    expect(await screen.findByText("This folder is empty.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(transport.list).toHaveBeenCalledTimes(2));
  });
});
