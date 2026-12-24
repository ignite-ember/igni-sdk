// @vitest-environment jsdom
/**
 * What the three screens share: the frame's layout from its own width, the
 * status tones and time formats, client-module markers, and a stylesheet that
 * reads only the chat's variables.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { formatDuration, formatRepeat, formatWhen, messageOf, StatusPill, toneOf } from "./parts.js";
import { isCompact, ScreenFrame, SCREEN_COMPACT_BELOW } from "./ScreenFrame.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the frame", () => {
  it("is compact when told, or when measured narrower than the cut", () => {
    expect(isCompact("compact", 0)).toBe(true);
    expect(isCompact("full", 100)).toBe(false);
    expect(isCompact("auto", 0)).toBe(false);
    expect(isCompact("auto", SCREEN_COMPACT_BELOW - 1)).toBe(true);
    expect(isCompact("auto", SCREEN_COMPACT_BELOW)).toBe(false);
  });

  it("follows its own width, and lets the observer go when it unmounts", () => {
    let report: (width: number) => void = () => undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: (entries: Array<{ contentRect: { width: number } }>) => void) {
          report = (width) => cb([{ contentRect: { width } }]);
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const { unmount } = render(<ScreenFrame title="Files">{(compact) => <p>{compact ? "narrow" : "wide"}</p>}</ScreenFrame>);
    const root = screen.getByRole("region", { name: "Files" });
    expect(screen.getByText("wide")).toBeTruthy();
    act(() => report(400));
    expect(screen.getByText("narrow")).toBeTruthy();
    expect(root.getAttribute("data-layout")).toBe("compact");
    act(() => report(900));
    expect(root.getAttribute("data-layout")).toBe("full");
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it("has a heading, its actions and the host's class", () => {
    render(
      <ScreenFrame title="Runs" className="mine" actions={<button>Go</button>}>
        {() => null}
      </ScreenFrame>,
    );
    expect(screen.getByRole("heading", { name: "Runs" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Go" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Runs" }).className).toBe("igni-chat igni-screen mine");
  });
});

describe("the parts", () => {
  it("tint a status by its tone", () => {
    expect(toneOf("running")).toBe("running");
    expect(toneOf("succeeded")).toBe("good");
    expect(toneOf("gave_up")).toBe("bad");
    expect(toneOf("interrupted")).toBe("warn");
    expect(toneOf("whatever")).toBe("muted");
    // Waiting for its time is nothing to warn about.
    expect(toneOf("pending")).toBe("muted");
    render(<StatusPill status="gave_up" />);
    expect(screen.getByText("gave up").getAttribute("data-tone")).toBe("bad");
  });

  it("says how often a task repeats the way people do", () => {
    expect(formatRepeat("every 1 days")).toBe("every day");
    expect(formatRepeat("every 7 days")).toBe("every week");
    expect(formatRepeat("every 1 weeks")).toBe("every week");
    expect(formatRepeat("every 30 minutes")).toBe("every 30 minutes");
    expect(formatRepeat("cron 0 9 * * 1-5")).toBe("cron 0 9 * * 1-5");
  });

  it("read durations and moments as people do", () => {
    expect(formatDuration(undefined)).toBe("—");
    expect(formatDuration(-1)).toBe("—");
    expect(formatDuration(Number.NaN)).toBe("—");
    expect(formatDuration(850)).toBe("850ms");
    expect(formatDuration(4200)).toBe("4.2s");
    expect(formatDuration(192_000)).toBe("3m12s");
    expect(formatWhen(null)).toBe("—");
    expect(formatWhen("")).toBe("—");
    expect(formatWhen("not a date")).toBe("not a date");
    expect(formatWhen(0)).not.toBe("—");
    expect(messageOf(new Error("x"))).toBe("x");
    expect(messageOf("y")).toBe("y");
  });
});

describe("the modules and the stylesheet", () => {
  it("mark the entries and components as client modules", () => {
    for (const file of [
      "../workflows/index.ts",
      "../schedules/index.ts",
      "../files/index.ts",
      "../workflows/Workflows.tsx",
      "../workflows/WorkflowRunView.tsx",
      "../workflows/StartWorkflowForm.tsx",
      "../schedules/Schedules.tsx",
      "../schedules/ScheduleForm.tsx",
      "../files/Files.tsx",
      "../files/FileNavigator.tsx",
      "../files/FileViewer.tsx",
      "../files/ImageZoomView.tsx",
      "../files/PdfFrame.tsx",
      "../files/ViewOptions.tsx",
      "../files/useFilesPrefs.ts",
      "../files/useProject.ts",
      "../markdown/FileMarkdown.tsx",
      "ScreenFrame.tsx",
      "parts.tsx",
      "TimeZonePicker.tsx",
    ]) {
      expect(readFileSync(resolve(__dirname, file), "utf-8").startsWith('"use client";\n'), file).toBe(true);
    }
  });

  it("lay out compact first: one column of fields, tap targets of 36px, chevrons inset from the edge", () => {
    const css = readFileSync(resolve(__dirname, "../../screens.css"), "utf-8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = (selector: string) => {
      const at = css.indexOf(`${selector} {`);
      expect(at, selector).toBeGreaterThanOrEqual(0);
      return css.slice(at, css.indexOf("}", at));
    };
    expect(rule('.igni-screen[data-layout="compact"] .igni-screen-fields')).toMatch(/grid-template-columns: minmax\(0, 1fr\)/);
    for (const selector of [
      '.igni-screen[data-layout="compact"] .igni-screen-choice label',
      '.igni-screen[data-layout="compact"] .igni-wf-phase-head',
      '.igni-screen[data-layout="compact"] .igni-screen-item',
      '.igni-screen[data-layout="compact"] .igni-screen-input',
      '.igni-screen[data-layout="compact"] .igni-files-row',
      ".igni-files-menu-item",
    ]) {
      const min = Number(/min-height: (\d+)px/.exec(rule(selector))?.[1]);
      expect(min, selector).toBeGreaterThanOrEqual(36);
    }
    for (const selector of [".igni-screen select.igni-screen-input", ".igni-tz-input"]) {
      const body = rule(selector);
      const inset = Math.min(...[...body.matchAll(/calc\(100% - (\d+)px\)/g)].map((m) => Number(m[1])));
      expect(inset, selector).toBeGreaterThanOrEqual(12);
      expect(Number(/padding-right: (\d+)px/.exec(body)?.[1]), selector).toBeGreaterThanOrEqual(36);
    }
    const chat = readFileSync(resolve(__dirname, "../../chat.css"), "utf-8");
    expect(chat).toMatch(/\.igni-chat-launcher-menu-item \{[^}]*min-height: 36px/);
    expect(chat).toMatch(/\.igni-chat-launcher-menu \{[^}]*border-radius: 8px[^}]*box-shadow/);
    expect(chat).not.toMatch(/igni-chat-launcher-tab/);
    expect(chat).toMatch(/\.igni-chat-launcher-screen \.igni-screen-title \{[^}]*clip-path: inset\(50%\)/);
    expect(chat).toMatch(/\.igni-chat-launcher-body\[hidden\],\s*\.igni-chat-launcher-bar\[hidden\] \{\s*display: none/);
  });

  it("draw every colour from the chat's variables, scoped under the screen", () => {
    const css = readFileSync(resolve(__dirname, "../../screens.css"), "utf-8");
    const body = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(body).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(body).not.toMatch(/rgba?\(/);
    expect(body).not.toMatch(/(^|\})\s*(html|body|:root|\*)\s*[{,]/);
    const pkg = JSON.parse(readFileSync(resolve(__dirname, "../../package.json"), "utf-8")) as {
      exports: Record<string, unknown>;
      files: string[];
    };
    expect(pkg.exports["./screens.css"]).toBe("./screens.css");
    for (const control of ['input[type="radio"]', 'input[type="checkbox"]', "select.igni-screen-input", 'input[type="number"]']) {
      expect(body, control).toMatch(new RegExp(`\\.igni-screen ${control.replace(/[.[\]"]/g, "\\$&")}[^{]*\\{[^}]*appearance: (none|textfield)`));
    }
    expect(pkg.files).toContain("screens.css");
    for (const entry of ["workflows", "schedules", "files"]) {
      expect(pkg.exports[`./${entry}`]).toEqual({
        types: `./dist/${entry}/index.d.ts`,
        node: `./dist/${entry}/index.js`,
        default: `./src/${entry}/index.ts`,
      });
    }
  });
});
