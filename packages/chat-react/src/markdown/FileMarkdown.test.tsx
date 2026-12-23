// @vitest-environment jsdom
/** A rendered Markdown file: where its links go, and what a hostile file cannot do to the host's page. */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FileMarkdown, resolveProjectPath } from "./FileMarkdown.js";

afterEach(cleanup);

function show(text: string, baseDir = "") {
  const onOpenFile = vi.fn();
  const onAnchor = vi.fn();
  return { ...render(<FileMarkdown text={text} baseDir={baseDir} onOpenFile={onOpenFile} onAnchor={onAnchor} />), onOpenFile, onAnchor };
}

describe("resolveProjectPath", () => {
  it.each([
    ["clients", "README.md", "clients/README.md"],
    ["clients/web", "../tauri/README.md", "clients/tauri/README.md"],
    ["docs", "./guide.md", "docs/guide.md"],
    ["deep/nested", "/CONTRIBUTING.md", "CONTRIBUTING.md"],
    ["docs", "guide.md#install", "docs/guide.md"],
    ["docs", "guide.md?raw=1", "docs/guide.md"],
    ["", "SECURITY.md", "SECURITY.md"],
    ["a", "../../../etc/passwd", "etc/passwd"],
    ["", "../x.md", "x.md"],
  ])("from %s, %s is %s", (base, href, path) => {
    expect(resolveProjectPath(base, href)).toBe(path);
  });
});

describe("links", () => {
  it("gives a heading GitHub's anchor, under the sanitizer's prefix", () => {
    show("## A headless run cannot ask you anything");
    expect(screen.getByRole("heading").id).toBe("user-content-a-headless-run-cannot-ask-you-anything");
  });

  it("asks for a heading of its own, leaving the page's address alone", () => {
    const { onAnchor, onOpenFile } = show("[note](#install)\n\n## Install");
    expect(fireEvent.click(screen.getByRole("link", { name: "note" }))).toBe(false);
    expect(onAnchor).toHaveBeenCalledWith("#install");
    expect(onOpenFile).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
  });

  it("opens another file of the project, at the heading its link names", () => {
    const { onOpenFile } = show('[a](guide.md#install) [b](my%20notes.md) <a href="%E0%A4%A.md">c</a>', "docs");
    fireEvent.click(screen.getByRole("link", { name: "a" }));
    expect(onOpenFile).toHaveBeenLastCalledWith("docs/guide.md", "install");
    fireEvent.click(screen.getByRole("link", { name: "b" }));
    expect(onOpenFile).toHaveBeenLastCalledWith("docs/my notes.md", undefined);
    fireEvent.click(screen.getByRole("link", { name: "c" }));
    expect(onOpenFile).toHaveBeenLastCalledWith("docs/%E0%A4%A.md", undefined);
  });

  it("never puts a project path in an address, where the host's site would answer it", () => {
    show("[a](/logout) [b](../admin?delete=1)", "docs");
    for (const link of screen.getAllByRole("link")) expect(link.getAttribute("href")).toBe("#");
  });

  it("opens the web beside the page, telling it nothing", () => {
    show("[a](https://example.com/x) [b](//example.com/y)");
    for (const link of screen.getAllByRole("link")) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });
});

describe("a file's own HTML", () => {
  it("keeps what READMEs use", () => {
    const { container } = show('<h1 align="center">Hi</h1>\n<details><summary>More</summary>text</details>\n\n<kbd>K</kbd>');
    expect(screen.getByRole("heading", { name: "Hi" }).getAttribute("align")).toBe("center");
    expect(container.querySelector("details summary")?.textContent).toBe("More");
    expect(container.querySelector("kbd")).toBeTruthy();
  });

  it("drops scripts, frames, forms, handlers, styles and script addresses", () => {
    const { container } = show(
      [
        "<script>window.bad = 1</script>",
        '<iframe src="https://example.com"></iframe>',
        '<form action="https://example.com"><button>Go</button></form>',
        '<p onclick="bad()" style="position:fixed;inset:0" class="igni-chat">p</p>',
        '<img src="https://example.com/a.png" onerror="bad()">',
        '<svg onload="bad()"></svg>',
        '<a href="javascript:bad()">js</a>',
        "",
        "[md](javascript:bad) [data](data:text/html,x) [vb](vbscript:x)",
      ].join("\n"),
    );
    expect(container.querySelectorAll("script, iframe, form, button, svg, style, object, embed")).toHaveLength(0);
    for (const el of container.querySelectorAll("*")) {
      for (const { name, value } of el.attributes) {
        expect(name).not.toMatch(/^on|^style$/);
        expect(value).not.toMatch(/javascript:|vbscript:|^data:/i);
        expect(value).not.toBe("igni-chat");
      }
    }
  });

  it("takes none of the page's own ids", () => {
    const { container } = show('<div id="root">x</div>');
    expect(container.querySelector("#root")).toBeNull();
    expect(container.querySelector("#user-content-root")).toBeTruthy();
  });

  it("asks the host's site for no picture, and tells the web's nothing", () => {
    const { container } = show(
      [
        "![logo](img/logo.png)",
        "![badge](https://example.com/b.svg)",
        "",
        '<picture><source srcset="/logout 1x, https://example.com/b.png 2x"><source srcset="https://example.com/c.png"><img src="/logout" alt="mine"></picture>',
      ].join("\n"),
    );
    expect(screen.getByText("logo").className).toBe("igni-files-md-alt");
    expect(screen.getByText("mine").className).toBe("igni-files-md-alt");
    const images = container.querySelectorAll("img");
    expect(images).toHaveLength(1);
    expect(images[0].getAttribute("referrerpolicy")).toBe("no-referrer");
    expect([...container.querySelectorAll("source")].map((s) => s.getAttribute("srcset"))).toEqual(["https://example.com/c.png"]);
  });
});
