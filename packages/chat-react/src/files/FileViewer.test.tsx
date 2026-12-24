// @vitest-environment jsdom
/** One file shown: where it is scrolled to, its lines, and what stands in for what cannot be drawn. */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FileViewer, hangOf } from "./FileViewer.js";
import { FILES_LABELS } from "./labels.js";
import { DEFAULT_PREFS, type FilesPrefs } from "./useFilesPrefs.js";
import type { ShownFile } from "./useProject.js";

const opened = vi.fn();

afterEach(() => {
  cleanup();
  opened.mockReset();
  vi.restoreAllMocks();
});

const text = (path: string, contents: string): ShownFile => ({ state: "text", path, file: { contents, size: contents.length } });
const bytes = (path: string, data: string): ShownFile => ({ state: "bytes", path, bytes: { data, mediaType: "text/html", size: 1 } });

function viewer(shown: ShownFile, scroll = new Map<string, number>(), prefs: Partial<FilesPrefs> = {}) {
  return (
    <FileViewer
      shown={shown}
      prefs={{ ...DEFAULT_PREFS, ...prefs }}
      scroll={scroll}
      onOpen={opened}
      onRetry={() => undefined}
      resting="Pick one"
      download={<button>Download</button>}
      labels={FILES_LABELS}
    />
  );
}

/** Every heading 400px below the top of the pane. */
function laidOut() {
  vi.spyOn(HTMLHeadingElement.prototype, "getBoundingClientRect").mockReturnValue({ top: 400 } as DOMRect);
}

const pane = (name: string) => screen.getByRole("group", { name });

describe("a wrapped line", () => {
  it("hangs under its own indent, with a limit", () => {
    expect(hangOf("plain", 2)).toBe(0);
    expect(hangOf("    four", 2)).toBe(4);
    expect(hangOf("\t\ttabs", 4)).toBe(8);
    expect(hangOf(" ".repeat(60) + "far", 2)).toBe(16);
  });
});

describe("where a file is scrolled to", () => {
  it("lands on the heading a link into another file names, not where that file was left", () => {
    laidOut();
    const scroll = new Map([["QUICKSTART.md", 900]]);
    const { rerender } = render(viewer(text("README.md", "[note](QUICKSTART.md#headless)"), scroll));
    fireEvent.click(screen.getByRole("link", { name: "note" }));
    expect(opened).toHaveBeenCalledWith("QUICKSTART.md");
    rerender(viewer({ state: "loading", path: "QUICKSTART.md" }, scroll));
    rerender(viewer(text("QUICKSTART.md", "intro\n\n## Headless"), scroll));
    expect(pane("QUICKSTART.md").scrollTop).toBe(400);
  });

  it("goes back to where it was when the link names no heading, or one that is not there", () => {
    laidOut();
    const scroll = new Map([["B.md", 900]]);
    const { rerender } = render(viewer(text("A.md", "[x](B.md) [y](B.md#nowhere)"), scroll));
    fireEvent.click(screen.getByRole("link", { name: "x" }));
    rerender(viewer(text("B.md", "## Here"), scroll));
    expect(pane("B.md").scrollTop).toBe(900);
    rerender(viewer(text("A.md", "[x](B.md) [y](B.md#nowhere)"), scroll));
    expect(pane("A.md").scrollTop).toBe(0);
    fireEvent.click(screen.getByRole("link", { name: "y" }));
    rerender(viewer(text("B.md", "## Here"), scroll));
    expect(pane("B.md").scrollTop).toBe(900);
  });

  it("does not carry a link's heading into a file the person opened instead", () => {
    laidOut();
    const { rerender } = render(viewer(text("A.md", "[x](B.md#setup)")));
    fireEvent.click(screen.getByRole("link", { name: "x" }));
    rerender(viewer(text("C.md", "## Setup")));
    expect(pane("C.md").scrollTop).toBe(0);
  });

  it("scrolls within the file when the link names its own heading", () => {
    laidOut();
    render(viewer(text("docs/guide.md", "[here](guide.md#setup) [top](#setup)\n\n## Setup")));
    for (const name of ["here", "top"]) {
      pane("guide.md").scrollTop = 0;
      fireEvent.click(screen.getByRole("link", { name }));
      expect(pane("guide.md").scrollTop).toBe(400);
    }
    expect(opened).not.toHaveBeenCalled();
  });

  it("remembers how far the person scrolled, and keeps it as the file is read again", () => {
    const scroll = new Map<string, number>();
    const { rerender } = render(viewer(text("a.ts", "one"), scroll));
    pane("a.ts").scrollTop = 70;
    fireEvent.scroll(pane("a.ts"));
    expect(scroll.get("a.ts")).toBe(70);
    rerender(viewer(text("a.ts", "one\ntwo"), scroll));
    expect(pane("a.ts").scrollTop).toBe(70);
  });
});

describe("what is drawn", () => {
  it("numbers each line, and shows a file's markup as its text", () => {
    const { container } = render(viewer(text("a.ts", "// <img src=x onerror=bad()>\n\nlet b"), undefined, { wordWrap: false, tabSize: 8 }));
    expect([...container.querySelectorAll(".igni-files-line-no")].map((n) => n.textContent)).toEqual(["1", "2", "3"]);
    expect(container.querySelector("img")).toBeNull();
    expect(pane("a.ts").textContent).toContain("<img src=x onerror=bad()>");
    expect(pane("a.ts").dataset.wrap).toBe("off");
    expect(pane("a.ts").style.tabSize).toBe("8");
  });

  it("shows Markdown as written when that is asked for", () => {
    render(viewer(text("a.md", "# Hi"), undefined, { renderMarkdown: false }));
    expect(screen.queryByRole("heading")).toBeNull();
    expect(pane("a.md").textContent).toBe("1# Hi");
  });

  it("frames a PDF as a PDF, whatever igni called it, and lets the address go", () => {
    const made = vi.fn((_: Blob) => "blob:pdf");
    const gone = vi.fn();
    Object.assign(URL, { createObjectURL: made, revokeObjectURL: gone });
    const { unmount } = render(viewer(bytes("a.pdf", btoa("<script>"))));
    expect(screen.getByTitle("a.pdf").getAttribute("src")).toBe("blob:pdf");
    expect(made.mock.calls[0][0].type).toBe("application/pdf");
    unmount();
    expect(gone).toHaveBeenCalledWith("blob:pdf");
  });

  it("offers the download where the browser shows no PDFs, or the bytes are not base64", () => {
    Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined });
    const { unmount } = render(viewer(bytes("a.pdf", "%%%")));
    expect(screen.getByText("No preview for this kind of file.")).toBeTruthy();
    unmount();
    Object.defineProperty(navigator, "pdfViewerEnabled", { configurable: true, value: false });
    try {
      render(viewer(bytes("a.pdf", btoa("x"))));
      expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
      expect(screen.queryByTitle("a.pdf")).toBeNull();
    } finally {
      Reflect.deleteProperty(navigator, "pdfViewerEnabled");
    }
  });

  it("says why a file was not read, that one is on its way, and that none is open", () => {
    const { rerender } = render(viewer({ state: "failed", path: "a", message: "too big" }));
    expect(screen.getByRole("alert").textContent).toBe("too big");
    rerender(viewer({ state: "loading", path: "d/a" }));
    expect(screen.getByRole("status", { name: "Reading a" })).toBeTruthy();
    rerender(viewer({ state: "none" }));
    expect(screen.getByText("Pick one")).toBeTruthy();
  });
});
