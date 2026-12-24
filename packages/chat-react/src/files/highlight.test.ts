// @vitest-environment jsdom
/** Highlighted HTML cut into lines, each whole by itself even where one span crosses a line break. */

import { describe, expect, it } from "vitest";

import hljs from "highlight.js/lib/common";
import { GUESS_BELOW, highlightToLines, resolveLanguage, splitHighlightedLines } from "./highlight.js";

describe("splitHighlightedLines", () => {
  it("keeps a span that crosses a newline closed and reopened per line", () => {
    const html = '<span class="hljs-comment">line one\nline two</span> after';
    expect(splitHighlightedLines(html)).toEqual([
      '<span class="hljs-comment">line one</span>',
      '<span class="hljs-comment">line two</span> after',
    ]);
  });

  it("handles nested spans across a break", () => {
    const html = '<span class="a">x<span class="b">y\nz</span>w</span>';
    expect(splitHighlightedLines(html)).toEqual([
      '<span class="a">x<span class="b">y</span></span>',
      '<span class="a"><span class="b">z</span>w</span>',
    ]);
  });

  it("drops the phantom trailing line from a final newline", () => {
    expect(splitHighlightedLines("a\nb\n")).toEqual(["a", "b"]);
  });

  it("keeps an intentional blank interior line", () => {
    expect(splitHighlightedLines("a\n\nb")).toEqual(["a", "", "b"]);
  });

  it("returns one line for one line", () => {
    expect(splitHighlightedLines("just text")).toEqual(["just text"]);
  });
});

describe("resolveLanguage", () => {
  it("resolves common kinds to ids highlight.js accepts", () => {
    expect(hljs.getLanguage(resolveLanguage("a/b.ts", "ts"))).toBeTruthy();
    expect(hljs.getLanguage(resolveLanguage("a/b.py"))).toBeTruthy();
  });

  it("maps an extension highlight.js does not know onto one it does", () => {
    // ``htm`` is not a highlight.js alias; the alias table sends it to xml.
    expect(resolveLanguage("a/page.htm")).toBe("xml");
  });

  it("falls back to auto-detect for an unknown kind", () => {
    expect(resolveLanguage("a/README", "")).toBe("");
    expect(resolveLanguage("a/data.unknownext")).toBe("");
  });
});

describe("highlightToLines", () => {
  it("produces one fragment per source line", () => {
    const lines = highlightToLines("x = 1\ny = 2\n", "python");
    expect(lines).toHaveLength(2);
  });

  it("escapes angle brackets rather than emitting raw HTML", () => {
    const lines = highlightToLines("a < b && c > d", "plaintext");
    expect(lines[0]).toContain("&lt;");
    expect(lines[0]).toContain("&gt;");
    expect(lines[0]).not.toContain("< b");
  });

  it("keeps a file's own tags as text, in a language, guessed and plain", () => {
    const hostile = '<img src=x onerror="alert(1)">\n</span><script>alert(1)</script>';
    for (const language of ["typescript", "xml", "", "plaintext"]) {
      const box = document.createElement("div");
      box.innerHTML = highlightToLines(hostile, language).join("");
      expect(box.querySelectorAll(":not(span)"), language).toHaveLength(0);
      expect(box.textContent, language).toBe(hostile.replace("\n", ""));
    }
  });

  it("leaves a long file of no known language plain rather than guess at it", () => {
    const long = "const a = 1;\n".repeat(GUESS_BELOW / 10);
    expect(highlightToLines(long, "")[0]).toBe("const a = 1;");
    expect(highlightToLines("const a = 1;", "")[0]).toContain("hljs-");
  });

  it("takes igni's name for the language first, and one an object has for none", () => {
    expect(resolveLanguage("a/b.txt", "python")).toBe("python");
    expect(resolveLanguage("a/b.py", "no-such")).toBe("py");
    expect(resolveLanguage("a", "constructor")).toBe("");
  });
});
