// @vitest-environment jsdom
/** The widget's panel made larger or smaller: dragged, by keyboard, filling the window, and kept between visits. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatLauncher, type ChatLauncherProps } from "./ChatLauncher.js";
import { clampPanel, movedEdge, PANEL_MIN, PANEL_SIZE_KEY, panelLimit, readPanelSize, RESIZE_STEP } from "./panelSize.js";
import type { ChatTransport } from "./transport.js";

const transport = (): ChatTransport => ({
  subscribe: () => () => {},
  send: async () => {},
  approve: async () => {},
  retry: async () => {},
  cancel: async () => {},
  upload: () => Promise.reject(new Error("no uploads here")),
});

const LARGE = { innerWidth: 1280, innerHeight: 860 };

const launcher = (props: Partial<ChatLauncherProps> = {}) =>
  render(<ChatLauncher chat={{ transport: transport() }} defaultOpen {...props} />);

const root = () => document.querySelector<HTMLElement>(".igni-chat-launcher")!;
const size = () => [root().style.getPropertyValue("--launcher-w"), root().style.getPropertyValue("--launcher-h")];
const edge = (name: string) => document.querySelector<HTMLElement>(`.igni-chat-launcher-resize[data-edge="${name}"]`)!;

/** Press an edge and move the pointer by (x, y); the pointer stays down until `up`. */
const drag = (name: string, x: number, y: number) => {
  fireEvent.pointerDown(edge(name), { button: 0, clientX: 500, clientY: 400 });
  fireEvent.pointerMove(edge(name), { clientX: 500 + x, clientY: 400 + y });
};
const letGo = (name: string) => fireEvent.pointerUp(edge(name));

beforeEach(() => {
  // jsdom has no PointerEvent, so a pointer's position would be lost.
  vi.stubGlobal("PointerEvent", MouseEvent);
  for (const [key, value] of Object.entries(LARGE)) vi.stubGlobal(key, value);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("the panel's size", () => {
  it("is held between the smallest panel and the window's room for it", () => {
    const limit = panelLimit(1280, 860, 20);
    expect(limit).toEqual({ width: 1240, height: 750 });
    expect(clampPanel({ width: 5000, height: 5000 }, limit)).toEqual(limit);
    expect(clampPanel({ width: 1, height: 1 }, limit)).toEqual({ ...PANEL_MIN });
    expect(clampPanel({ width: 400, height: 640 }, { width: 300, height: 200 })).toEqual({ width: 300, height: 200 });
  });

  it("follows only the edge that moved", () => {
    const from = { width: 400, height: 600 };
    expect(movedEdge(from, "side", 50, 30)).toEqual({ width: 450, height: 600 });
    expect(movedEdge(from, "top", 50, 30)).toEqual({ width: 400, height: 630 });
    expect(movedEdge(from, "corner", 50, 30)).toEqual({ width: 450, height: 630 });
  });

  it.each(["not json", "null", "7", '{"width":"400","height":600}', '{"width":10,"height":600}', '{"width":600}'])(
    "is the host's where storage holds %s",
    (held) => {
      localStorage.setItem(PANEL_SIZE_KEY, held);
      expect(readPanelSize()).toBeNull();
      launcher();
      expect(size()).toEqual(["400px", "640px"]);
    },
  );
});

describe("dragging the panel", () => {
  it("grows it away from its corner and keeps the size for the next visit", () => {
    const { unmount } = launcher();
    drag("corner", -200, -50);
    expect(size()).toEqual(["600px", "690px"]);
    expect(root().dataset.resizing).toBe("corner");
    expect(localStorage.getItem(PANEL_SIZE_KEY)).toBeNull();
    letGo("corner");
    expect(root().dataset.resizing).toBeUndefined();
    unmount();
    launcher();
    expect(size()).toEqual(["600px", "690px"]);
  });

  it("goes the other way in the bottom-left corner", () => {
    launcher({ position: "bottom-left" });
    drag("side", 120, -90);
    letGo("side");
    expect(size()).toEqual(["520px", "640px"]);
  });

  it("goes back to where it was when the browser takes the pointer away", () => {
    launcher();
    drag("top", 0, -80);
    expect(size()).toEqual(["400px", "720px"]);
    fireEvent.pointerCancel(edge("top"));
    expect(size()).toEqual(["400px", "640px"]);
    expect(localStorage.getItem(PANEL_SIZE_KEY)).toBeNull();
  });

  it("is only for the main button, and a double click gives the host's size back", () => {
    launcher();
    fireEvent.pointerDown(edge("side"), { button: 2, clientX: 500 });
    fireEvent.pointerMove(edge("side"), { clientX: 100 });
    expect(size()).toEqual(["400px", "640px"]);
    drag("side", -100, 0);
    letGo("side");
    expect(size()[0]).toBe("500px");
    fireEvent.doubleClick(edge("side"));
    expect(size()).toEqual(["400px", "640px"]);
    expect(localStorage.getItem(PANEL_SIZE_KEY)).toBeNull();
  });

  it("works from the keyboard on the corner", () => {
    launcher();
    const corner = screen.getByRole("button", { name: "Resize chat with the arrow keys" });
    fireEvent.keyDown(corner, { key: "ArrowLeft" });
    fireEvent.keyDown(corner, { key: "ArrowUp" });
    expect(size()).toEqual([`${400 + RESIZE_STEP}px`, `${640 + RESIZE_STEP}px`]);
    fireEvent.keyDown(corner, { key: "ArrowRight" });
    fireEvent.keyDown(corner, { key: "ArrowDown" });
    fireEvent.keyDown(corner, { key: "a" });
    expect(size()).toEqual(["400px", "640px"]);
  });

  it("still works where the browser keeps nothing", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    launcher();
    drag("side", -100, 0);
    letGo("side");
    expect(size()[0]).toBe("500px");
  });
});

describe("filling the window", () => {
  it("is one button there and back, with nothing to drag meanwhile", () => {
    launcher();
    fireEvent.click(screen.getByRole("button", { name: "Expand chat" }));
    expect(root().classList).toContain("igni-chat-launcher--filled");
    expect(edge("corner")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Restore chat size" }));
    expect(root().classList).not.toContain("igni-chat-launcher--filled");
    expect(edge("corner")).not.toBeNull();
  });

  it("and dragging are both left out when the host says so, and a kept size is ignored", () => {
    localStorage.setItem(PANEL_SIZE_KEY, '{"width":700,"height":700}');
    launcher({ resizable: false });
    expect(size()).toEqual(["400px", "640px"]);
    expect(screen.queryByRole("button", { name: "Expand chat" })).toBeNull();
    expect(document.querySelector(".igni-chat-launcher-resize")).toBeNull();
  });

  it("is not offered on a phone, whose sheet already does", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    launcher();
    expect(screen.queryByRole("button", { name: "Expand chat" })).toBeNull();
    expect(document.querySelector(".igni-chat-launcher-resize")).toBeNull();
  });
});

describe("the chat in the panel", () => {
  const measured = (width: number) => {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(width);
  };
  const layout = () => document.querySelector(".igni-chat-launcher-body .igni-chat")!.getAttribute("data-layout");

  it("is compact in a narrow panel, and a host's own layout stands", () => {
    measured(400);
    const { unmount } = launcher();
    expect(layout()).toBe("compact");
    unmount();
    launcher({ chat: { transport: transport(), layout: "full" } });
    expect(layout()).toBe("full");
  });

  it("takes its wide form once the panel has the room", () => {
    measured(900);
    launcher();
    expect(layout()).toBe("full");
  });
});
