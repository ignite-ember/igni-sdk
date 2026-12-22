// @vitest-environment jsdom
/**
 * The portal-style tabs, the screen header that holds them beside the title,
 * the actions a host's header takes, and the Refresh icon button.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RefreshButton } from "./parts.js";
import { ScreenActionsContext, ScreenFrame } from "./ScreenFrame.js";
import { ScreenTabs } from "./ScreenTabs.js";

afterEach(cleanup);

type F = "active" | "all" | "done";
const TABS = [
  { value: "active" as const, label: "Active", count: 2 },
  { value: "all" as const, label: "All", count: 4 },
  { value: "done" as const, label: "Done" },
];

function Harness({ onChange = () => undefined }: { onChange?: (v: F) => void }) {
  const [v, setV] = useState<F>("active");
  return (
    <ScreenTabs
      label="Show"
      controls="the-list"
      tabs={TABS}
      value={v}
      onChange={(next) => {
        setV(next);
        onChange(next);
      }}
    />
  );
}

describe("<ScreenTabs>", () => {
  it("is a named tablist, the chosen tab selected and alone in the Tab order, with counts", () => {
    render(<Harness />);
    const list = screen.getByRole("tablist", { name: "Show" });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Active2", "All4", "Done"]);
    expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    expect(tabs.every((t) => t.getAttribute("aria-controls") === "the-list")).toBe(true);
    expect(tabs[0].querySelector(".igni-screen-count-pill")?.textContent).toBe("2");
    expect(tabs[2].querySelector(".igni-screen-count-pill")).toBeNull();
  });

  it("chooses on click", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: /^Done/ }));
    expect(onChange).toHaveBeenCalledWith("done");
    expect(screen.getByRole("tab", { name: /^Done/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("moves and chooses with the arrows, wrapping, and Home and End, taking the focus along", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const tab = (n: RegExp) => screen.getByRole("tab", { name: n });
    const list = screen.getByRole("tablist");
    tab(/^Active/).focus();
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab(/^All/));
    fireEvent.keyDown(list, { key: "ArrowLeft" });
    fireEvent.keyDown(list, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(tab(/^Done/));
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab(/^Active/));
    fireEvent.keyDown(list, { key: "End" });
    expect(document.activeElement).toBe(tab(/^Done/));
    fireEvent.keyDown(list, { key: "Home" });
    expect(document.activeElement).toBe(tab(/^Active/));
    expect(onChange.mock.calls.map((c) => c[0])).toEqual(["all", "active", "done", "active", "done", "active"]);
    expect(fireEvent.keyDown(list, { key: "x" })).toBe(true);
  });
});

describe("the screen header", () => {
  it("holds the tabs beside the title, and the actions at its side", () => {
    render(
      <ScreenFrame title="Scheduled tasks" tabs={<Harness />} actions={<button>New</button>}>
        {() => null}
      </ScreenFrame>,
    );
    const head = screen.getByRole("banner");
    expect(head.hasAttribute("data-tabs")).toBe(true);
    expect(within(head).getByRole("heading", { name: "Scheduled tasks" }).parentElement).toBe(within(head).getByRole("tablist").parentElement);
    expect(within(head).getByRole("button", { name: "New" }).closest(".igni-screen-actions")).not.toBeNull();
  });

  it("hands its actions to a host's header when one is given", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      render(
        <ScreenActionsContext.Provider value={host}>
          <ScreenFrame title="Files" actions={<button>Upload</button>}>
            {() => null}
          </ScreenFrame>
        </ScreenActionsContext.Provider>,
      );
      expect(within(host).getByRole("button", { name: "Upload" })).toBeTruthy();
      expect(within(screen.getByRole("banner")).queryByRole("button", { name: "Upload" })).toBeNull();
      expect(screen.getByRole("banner").hasAttribute("data-tabs")).toBe(false);
    } finally {
      host.remove();
    }
  });
});

describe("the Refresh button", () => {
  it("is an icon with a name and a tooltip", () => {
    const onClick = vi.fn();
    render(<RefreshButton onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Refresh" });
    expect(button.getAttribute("title")).toBe("Refresh");
    expect(button.textContent).toBe("");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalled();
  });
});

describe("the tab and header styles", () => {
  const css = readFileSync(resolve(__dirname, "../../screens.css"), "utf-8");
  const chat = readFileSync(resolve(__dirname, "../../chat.css"), "utf-8");
  const rule = (src: string, sel: string) => {
    const at = src.indexOf(`${sel} {`);
    expect(at, sel).toBeGreaterThanOrEqual(0);
    return src.slice(at, src.indexOf("}", at));
  };

  it("draw the portal's tabs: faint until chosen, the chosen on a raised fill, a count pill, wrapping", () => {
    expect(rule(css, ".igni-screen-tab")).toMatch(/color: var\(--fg-faint\)/);
    expect(css).toMatch(/\.igni-screen-tab\[aria-selected="true"\] \{\s*background: var\(--bg-raised\)/);
    expect(rule(css, ".igni-screen-count-pill")).toMatch(/border-radius: var\(--radius-pill\)/);
    expect(rule(css, ".igni-screen-tabs")).toMatch(/flex-wrap: wrap/);
    expect(css).not.toMatch(/igni-screen-filter/);
  });

  it("keep a launcher view's header only when it has tabs, and its actions in the panel header", () => {
    expect(chat).toMatch(/\.igni-chat-launcher-screen \.igni-screen-head:not\(\[data-tabs\]\) \{\s*display: none/);
    expect(rule(chat, ".igni-chat-launcher-view-actions[hidden]")).toMatch(/display: none/);
  });
});
