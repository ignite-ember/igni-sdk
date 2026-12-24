// @vitest-environment jsdom
/**
 * Motion: every animation and transition stops under reduced motion; the
 * keyframes the screens name exist; the direction of a view switch, the
 * compact entrances, the sliding tab fill, popping counts, skeletons,
 * the collapse, run progress and upload progress.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-virtuoso", async () => {
  const { forwardRef } = await import("react");
  return {
    Virtuoso: forwardRef(function Virtuoso({ data, itemContent }: { data: unknown[]; itemContent: (i: number, item: unknown) => ReactNode }) {
      return <div>{data.map((item, i) => <div key={i}>{itemContent(i, item)}</div>)}</div>;
    }),
  };
});

import { ChatLauncher } from "./ChatLauncher.js";
import { Files } from "./files/Files.js";
import type { FilesTransport } from "./files/transport.js";
import { Collapse, Skeleton } from "./screens/parts.js";
import { ScreenTabs } from "./screens/ScreenTabs.js";
import type { ChatTransport } from "./transport.js";
import { fromDetail } from "./workflows/runModel.js";
import { WorkflowRunView } from "./workflows/WorkflowRunView.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const chatCss = readFileSync(resolve(__dirname, "../chat.css"), "utf-8");
const screensCss = readFileSync(resolve(__dirname, "../screens.css"), "utf-8");

describe("reduced motion", () => {
  it("stops every animation and transition in the chat, the screens and the launcher", () => {
    const at = chatCss.lastIndexOf("@media (prefers-reduced-motion: reduce)");
    const block = chatCss.slice(at, chatCss.indexOf("\n}\n", at));
    const selectors = block.slice(block.indexOf("{") + 1, block.indexOf("{", block.indexOf("{") + 1)).split(",").map((x) => x.trim());
    for (const sel of [".igni-chat *", ".igni-chat *::before", ".igni-chat *::after", ".igni-chat-launcher", ".igni-chat-launcher *", ".igni-chat-launcher *::before", ".igni-chat-launcher *::after"]) {
      expect(selectors, sel).toContain(sel);
    }
    expect(block).toMatch(/animation: none !important;\s*transition: none !important;/);
  });

  it("names only keyframes that exist", () => {
    const all = chatCss + screensCss;
    const defined = new Set([...all.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1]));
    const used = new Set(
      [...(screensCss + chatCss.slice(chatCss.indexOf("/* Motion, as igni's app moves"))).matchAll(/animation: ([\w-]+) /g)].map((m) => m[1]),
    );
    for (const name of used) if (name !== "none") expect(defined, name).toContain(name);
    expect(defined).toContain("item-in");
  });

  it("keeps to transform and opacity for the entrances, and under 200ms for the one-offs", () => {
    for (const name of ["item-in", "menu-pop", "igni-view-forward", "igni-view-back", "igni-fade-in", "igni-count-pop"]) {
      const at = (chatCss + screensCss).indexOf(`@keyframes ${name} {`);
      const body = (chatCss + screensCss).slice(at, (chatCss + screensCss).indexOf("\n}\n", at));
      expect(body, name).not.toMatch(/\b(width|height|top|left|margin|padding):/);
    }
    expect(chatCss).toMatch(/--igni-motion-slow: 180ms/);
    expect(chatCss).toMatch(/animation: menu-pop 140ms/);
  });
});

function chat(): ChatTransport {
  return {
    subscribe: () => () => undefined,
    send: async () => undefined,
    approve: async () => undefined,
    cancel: async () => undefined,
    retry: async () => undefined,
    upload: async (f: File) => ({ name: f.name, path: f.name }),
  };
}

describe("the launcher's view switch", () => {
  it("enters a view forward and the chat back, and fades the title in anew", () => {
    render(<ChatLauncher chat={{ transport: chat() }} title="Isora" tabs={[{ id: "files", label: "Files", content: <p>files</p> }]} defaultOpen />);
    const dialog = screen.getByRole("dialog");
    expect(dialog.hasAttribute("data-nav")).toBe(false);
    const titles = () => document.querySelector(".igni-chat-launcher-titles");
    const first = titles();
    fireEvent.click(screen.getByRole("button", { name: "Views" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Files" }));
    expect(dialog.getAttribute("data-nav")).toBe("forward");
    expect(titles()).not.toBe(first);
    fireEvent.click(screen.getByRole("button", { name: "Back to Chat" }));
    expect(dialog.getAttribute("data-nav")).toBe("back");
    expect(chatCss).toMatch(/\[data-nav="forward"\] \.igni-chat-launcher-body \{\s*animation: igni-view-forward/);
    expect(chatCss).toMatch(/\[data-nav="back"\] \.igni-chat-launcher-body \{\s*animation: igni-view-back/);
  });

  it("does not move when the view picked is the one open", () => {
    render(<ChatLauncher chat={{ transport: chat() }} tabs={[{ id: "files", label: "Files", content: <p>files</p> }]} defaultOpen />);
    fireEvent.click(screen.getByRole("button", { name: "Views" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Chat" }));
    expect(screen.getByRole("dialog").hasAttribute("data-nav")).toBe(false);
  });
});

describe("the tabs' sliding fill", () => {
  it("sits under the chosen tab once the row is laid out, and pops a count that changes", () => {
    const sizes = new Map([["A", [0, 60]], ["B", [64, 50]]]);
    for (const prop of ["offsetLeft", "offsetWidth", "offsetTop", "offsetHeight"] as const) {
      vi.spyOn(HTMLElement.prototype, prop, "get").mockImplementation(function (this: HTMLElement) {
        const entry = sizes.get(this.textContent?.replace(/\d+$/, "") ?? "");
        if (!entry) return 0;
        return prop === "offsetLeft" ? entry[0] : prop === "offsetWidth" ? entry[1] : prop === "offsetHeight" ? 32 : 0;
      });
    }
    const tabs = (n: number) => [
      { value: "A" as const, label: "A", count: n },
      { value: "B" as const, label: "B" },
    ];
    const { rerender, container } = render(<ScreenTabs label="L" tabs={tabs(1)} value="A" onChange={() => undefined} />);
    const fill = container.querySelector<HTMLElement>(".igni-screen-tab-fill")!;
    expect(screen.getByRole("tablist").hasAttribute("data-sliding")).toBe(true);
    expect(fill.style.transform).toBe("translate(0px, 0px)");
    expect(fill.style.width).toBe("60px");
    const pill = container.querySelector(".igni-screen-count-pill");
    rerender(<ScreenTabs label="L" tabs={tabs(1)} value="B" onChange={() => undefined} />);
    expect(container.querySelector<HTMLElement>(".igni-screen-tab-fill")!.style.transform).toBe("translate(64px, 0px)");
    expect(container.querySelector(".igni-screen-count-pill")).toBe(pill);
    rerender(<ScreenTabs label="L" tabs={tabs(2)} value="B" onChange={() => undefined} />);
    expect(container.querySelector(".igni-screen-count-pill")).not.toBe(pill);
    vi.restoreAllMocks();
  });

  it("draws no fill before the row is laid out, so the chosen tab keeps its own", () => {
    const { container } = render(<ScreenTabs label="L" tabs={[{ value: "A", label: "A" }]} value="A" onChange={() => undefined} />);
    expect(container.querySelector(".igni-screen-tab-fill")).toBeNull();
    expect(screen.getByRole("tablist").hasAttribute("data-sliding")).toBe(false);
  });

  it("follows the row as it resizes", () => {
    let resize: () => void = () => undefined;
    const observed: Element[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          resize = cb;
        }
        observe(el: Element) {
          observed.push(el);
        }
        disconnect() {}
      },
    );
    let left = 10;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(40);
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(() => left);
    const { container } = render(<ScreenTabs label="L" tabs={[{ value: "A", label: "A" }]} value="A" onChange={() => undefined} />);
    expect(observed).toEqual([screen.getByRole("tablist")]);
    left = 90;
    act(() => resize());
    expect(container.querySelector<HTMLElement>(".igni-screen-tab-fill")!.style.transform).toBe("translate(90px, 0px)");
    vi.restoreAllMocks();
  });
});

describe("loading, collapsing and progress", () => {
  it("shows a skeleton read out as what is loading", () => {
    render(<Skeleton label="Reading runs" rows={2} />);
    const status = screen.getByRole("status", { name: "Reading runs" });
    expect(status.querySelectorAll(".igni-skeleton-row")).toHaveLength(2);
  });

  it("collapses out of the Tab order and away from screen readers", () => {
    const { rerender, container } = render(
      <Collapse open={false}>
        <input aria-label="inside" />
      </Collapse>,
    );
    const box = container.firstElementChild as HTMLElement;
    expect(box.hasAttribute("inert")).toBe(true);
    expect(box.getAttribute("aria-hidden")).toBe("true");
    rerender(
      <Collapse open>
        <input aria-label="inside" />
      </Collapse>,
    );
    expect(box.hasAttribute("inert")).toBe(false);
    expect(box.hasAttribute("data-open")).toBe(true);
    expect(screen.getByLabelText("inside")).toBeTruthy();
  });

  it("fills a run's progress by the calls that have finished", () => {
    const run = fromDetail({
      workflow_run_id: "r",
      name: "w",
      state: "running",
      started_at: 0,
      last_seq: 0,
      phases: [{ phase_id: "p", title: "P", state: "running", started_at: 0 }],
      agent_calls: [
        { id: "a", label: "a", phase_id: "p", state: "completed", started_at: 0, ended_at: 1 },
        { id: "b", label: "b", phase_id: "p", state: "running", started_at: 0 },
        { id: "c", label: "c", phase_id: null, state: "failed", started_at: 0, ended_at: 1 },
        { id: "d", label: "d", phase_id: null, state: "running", started_at: 0 },
      ],
    });
    render(<WorkflowRunView run={run} now={5} />);
    const bar = screen.getByRole("progressbar", { name: "Agent calls finished" });
    expect(bar.getAttribute("aria-valuenow")).toBe("2");
    expect(bar.getAttribute("aria-valuemax")).toBe("4");
    expect((bar.firstElementChild as HTMLElement).style.transform).toBe("scaleX(0.5)");
  });

  it("shows an upload's progress while igni stores the file, then the note", async () => {
    let finish: () => void = () => undefined;
    const transport: FilesTransport = {
      list: async () => ({ paths: ["a.txt"], total: 1 }),
      readText: async () => ({ contents: "", size: 0 }),
      readBytes: async () => ({ data: "", mediaType: "", size: 0 }),
      upload: (f: File) => new Promise((r) => (finish = () => r({ path: f.name, size: 1 }))),
    };
    render(<Files transport={transport} layout="full" />);
    expect(screen.getByRole("status", { name: "Reading the project's files…" })).toBeTruthy();
    await screen.findByRole("button", { name: "a.txt" });
    fireEvent.change(screen.getByLabelText("Files to upload"), { target: { files: [new File(["x"], "x.txt")] } });
    expect(await screen.findByRole("progressbar", { name: "Uploading x.txt…" })).toBeTruthy();
    await act(async () => finish());
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect((await screen.findByText(/^Uploaded x\.txt for this session/)).getAttribute("role")).toBe("status");
  });
});
