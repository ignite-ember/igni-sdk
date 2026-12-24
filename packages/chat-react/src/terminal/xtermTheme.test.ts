// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { readXtermLook, watchTheme } from "./xtermTheme.js";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function root(style = ""): HTMLElement {
  const outer = document.createElement("div");
  const el = document.createElement("section");
  el.setAttribute("style", style);
  outer.append(el);
  document.body.append(outer);
  return el;
}

describe("the terminal's theme", () => {
  it("is the screen's own tokens", () => {
    const look = readXtermLook(root("--bg-inset:#101112;--fg:#fafafa;--accent:#112233;--font-mono:Menlo"));
    expect(look.fontFamily).toBe("Menlo");
    expect(look.theme).toEqual({
      background: "#101112",
      foreground: "#fafafa",
      cursor: "#112233",
      cursorAccent: "#101112",
      selectionBackground: "#11223355",
    });
  });

  it("falls back to igni's when the styles are not there", () => {
    expect(readXtermLook(root()).theme.background).toBe("#1f1f1d");
  });

  it("turns a colour xterm cannot read into one it can", () => {
    const fills: string[] = [];
    const canvas = {
      clearRect: () => undefined,
      fillRect: () => undefined,
      getImageData: () => ({ data: [1, 171, 255, 255] }),
      set fillStyle(color: string) {
        fills.push(color);
      },
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvas as never);
    const look = readXtermLook(root("--bg-inset:oklch(0.2 0 0);--fg:#fafafa;--accent:#112233"));
    expect(look.theme.background).toBe("#01abff");
    expect(fills).toEqual(["oklch(0.2 0 0)"]);
  });

  it("is read again when the theme moves on the screen or above it, until stopped", async () => {
    const el = root();
    const changed = vi.fn();
    const stop = watchTheme(el, changed);
    document.documentElement.setAttribute("data-theme", "light");
    await Promise.resolve();
    expect(changed).toHaveBeenCalledTimes(1);
    el.parentElement!.className = "dark";
    await Promise.resolve();
    expect(changed).toHaveBeenCalledTimes(2);
    stop();
    document.documentElement.removeAttribute("data-theme");
    await Promise.resolve();
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
