// @vitest-environment jsdom
/**
 * The conversation keeps to its end while the person reads there, follows
 * content that grows after layout, and brings a new approval into view.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What the list asked Virtuoso to do, and the scroller it was handed. */
const virtuoso = vi.hoisted(() => ({
  scrollToIndex: [] as { index: number; align?: string }[],
  scroller: null as HTMLElement | null,
  atBottom: null as ((atBottom: boolean) => void) | null,
  props: {} as Record<string, unknown>,
}));

vi.mock("react-virtuoso", async () => {
  const { forwardRef, useEffect, useImperativeHandle } = await import("react");
  return {
    Virtuoso: forwardRef(function Virtuoso(
      {
        data,
        itemContent,
        scrollerRef,
        atBottomStateChange,
      }: {
        data: unknown[];
        itemContent: (i: number, item: unknown) => ReactNode;
        scrollerRef?: (el: HTMLElement | null) => void;
        atBottomStateChange?: (atBottom: boolean) => void;
      },
      ref,
    ) {
      virtuoso.props = arguments[0] as Record<string, unknown>;
      useImperativeHandle(ref, () => ({
        scrollToIndex: (location: { index: number; align?: string }) => virtuoso.scrollToIndex.push(location),
      }));
      useEffect(() => {
        virtuoso.atBottom = atBottomStateChange ?? null;
        if (virtuoso.scroller) scrollerRef?.(virtuoso.scroller);
        return () => scrollerRef?.(null);
      }, []);
      return (
        <div>
          {data.map((item, i) => (
            <div key={i}>{itemContent(i, item)}</div>
          ))}
        </div>
      );
    }),
  };
});

import { ConversationList } from "./ConversationList.js";
import type { ChatItem } from "./model.js";
import { AT_END_WITHIN, distanceFromEnd, useStickToBottom } from "./stickToBottom.js";

/** A scroller whose heights the test sets, and the ResizeObservers watching it. */
function fakeScroller(height: number, client: number, top: number) {
  // Virtuoso's shape: the scroller, a fixed viewport, and the item list and footer in it.
  const el = document.createElement("div");
  const viewport = el.appendChild(document.createElement("div"));
  viewport.appendChild(document.createElement("div"));
  viewport.appendChild(document.createElement("div"));
  const metrics = { height, client };
  Object.defineProperty(el, "scrollHeight", { get: () => metrics.height });
  Object.defineProperty(el, "clientHeight", { get: () => metrics.client });
  el.scrollTop = top;
  return { el, metrics };
}

let observers: { callback: () => void; targets: Element[] }[] = [];
class FakeObserver {
  entry: { callback: () => void; targets: Element[] };
  constructor(callback: () => void) {
    this.entry = { callback, targets: [] };
    observers.push(this.entry);
  }
  observe(target: Element) {
    this.entry.targets.push(target);
  }
  disconnect() {
    observers = observers.filter((o) => o !== this.entry);
  }
}
const grow = () => act(() => observers.forEach((o) => o.callback()));

beforeEach(() => {
  observers = [];
  virtuoso.scrollToIndex = [];
  virtuoso.scroller = null;
  vi.stubGlobal("ResizeObserver", FakeObserver);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness({ onReady }: { onReady: (api: ReturnType<typeof useStickToBottom>) => void }) {
  const api = useStickToBottom();
  onReady(api);
  return null;
}

function mount() {
  let api!: ReturnType<typeof useStickToBottom>;
  render(<Harness onReady={(a) => (api = a)} />);
  return () => api;
}

describe("keeping to the end", () => {
  it("measures the distance from the end", () => {
    const { el } = fakeScroller(1000, 400, 550);
    expect(distanceFromEnd(el)).toBe(50);
    el.scrollTop = 600;
    expect(distanceFromEnd(el)).toBe(0);
  });

  it("follows content that grows after layout while the person reads the end", () => {
    const api = mount();
    const { el, metrics } = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(el));
    const viewport = el.firstElementChild as HTMLElement;
    expect(observers[0].targets).toEqual([el, viewport, viewport.children[0], viewport.children[1]]);
    metrics.height = 1300;
    grow();
    expect(el.scrollTop).toBe(1300);
  });

  it("stays put once the person scrolls up, and sticks again on request", () => {
    const api = mount();
    const { el, metrics } = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(el));
    el.scrollTop = 600 - AT_END_WITHIN - 1;
    fireEvent.scroll(el);
    expect(api().sticking()).toBe(false);
    metrics.height = 1300;
    grow();
    expect(el.scrollTop).toBe(600 - AT_END_WITHIN - 1);
    act(() => api().stick());
    expect(api().sticking()).toBe(true);
    expect(el.scrollTop).toBe(1300);
  });

  it("counts a scroll within the margin as still at the end", () => {
    const api = mount();
    const { el, metrics } = fakeScroller(1000, 400, 600 - AT_END_WITHIN);
    act(() => api().scrollerRef(el));
    fireEvent.scroll(el);
    expect(api().sticking()).toBe(true);
    metrics.height = 1100;
    grow();
    expect(el.scrollTop).toBe(1100);
  });

  it("listens only to the scroller it has now", () => {
    const api = mount();
    const first = fakeScroller(1000, 400, 600);
    const second = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(first.el));
    act(() => api().scrollerRef(second.el));
    first.el.scrollTop = 0;
    fireEvent.scroll(first.el);
    expect(api().sticking()).toBe(true);
    expect(observers).toHaveLength(1);
    expect(observers[0].targets[0]).toBe(second.el);
  });

  it("lets go of a scroller it no longer has", () => {
    const api = mount();
    const { el } = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(el));
    act(() => api().scrollerRef(null));
    expect(observers).toHaveLength(0);
    expect(api().scroller()).toBeNull();
    el.scrollTop = 0;
    fireEvent.scroll(el);
    expect(api().sticking()).toBe(true);
  });
});

const user = (id: number, text: string): ChatItem => ({ kind: "user", id, text }) as ChatItem;
const approval = (id: number, state = "pending"): ChatItem =>
  ({
    kind: "approval",
    id,
    runId: "r1",
    state,
    resolved: [],
    requirements: [{ requirement_id: `q${id}`, tool_name: "docchain_update", friendly_name: "Update document" }],
  }) as ChatItem;

describe("the person moving up while it streams", () => {
  it("stops following on a small upward wheel, a finger dragging down, or an upward key", () => {
    for (const move of [
      (el: HTMLElement) => fireEvent.wheel(el, { deltaY: -3 }),
      (el: HTMLElement) => {
        fireEvent.touchStart(el, { touches: [{ clientY: 100 }] });
        fireEvent.touchMove(el, { touches: [{ clientY: 104 }] });
      },
      (el: HTMLElement) => fireEvent.keyDown(el, { key: "PageUp" }),
      (el: HTMLElement) => fireEvent.keyDown(el, { key: "ArrowUp" }),
      (el: HTMLElement) => fireEvent.keyDown(el, { key: "Home" }),
    ]) {
      const api = mount();
      const { el, metrics } = fakeScroller(1000, 400, 600);
      act(() => api().scrollerRef(el));
      move(el);
      expect(api().sticking()).toBe(false);
      metrics.height = 1200;
      grow();
      expect(el.scrollTop).toBe(600);
      cleanup();
    }
  });

  it("keeps following on a downward wheel, a finger dragging up, or other keys", () => {
    const api = mount();
    const { el } = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(el));
    fireEvent.wheel(el, { deltaY: 3 });
    fireEvent.touchStart(el, { touches: [{ clientY: 100 }] });
    fireEvent.touchMove(el, { touches: [{ clientY: 96 }] });
    fireEvent.keyDown(el, { key: "PageDown" });
    expect(api().sticking()).toBe(true);
  });

  it("stops on a scroll up away from the end, with no wheel or key seen", () => {
    const api = mount();
    const { el } = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(el));
    el.scrollTop = 600 - AT_END_WITHIN - 2;
    fireEvent.scroll(el);
    expect(api().sticking()).toBe(false);
  });

  it("keeps following when a shrink clamps the scroller up but still at the end", () => {
    const api = mount();
    const { el, metrics } = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(el));
    metrics.height = 980;
    el.scrollTop = 580;
    fireEvent.scroll(el);
    expect(api().sticking()).toBe(true);
  });

  it("follows again only when the person's own move down brings them to the end", () => {
    for (const down of [
      (el: HTMLElement) => fireEvent.wheel(el, { deltaY: 40 }),
      (el: HTMLElement) => {
        fireEvent.touchStart(el, { touches: [{ clientY: 100 }] });
        fireEvent.touchMove(el, { touches: [{ clientY: 90 }] });
      },
      (el: HTMLElement) => fireEvent.keyDown(el, { key: "End" }),
      (el: HTMLElement) => fireEvent.keyDown(el, { key: "PageDown" }),
      (el: HTMLElement) => fireEvent.keyDown(el, { key: "ArrowDown" }),
      (el: HTMLElement) => fireEvent.keyDown(el, { key: " " }),
      (el: HTMLElement) => fireEvent.pointerDown(el),
    ]) {
      const api = mount();
      const { el } = fakeScroller(1000, 400, 600);
      act(() => api().scrollerRef(el));
      fireEvent.wheel(el, { deltaY: -50 });
      el.scrollTop = 500;
      fireEvent.scroll(el);
      down(el);
      el.scrollTop = 580;
      fireEvent.scroll(el);
      expect(api().sticking()).toBe(false);
      el.scrollTop = 600 - AT_END_WITHIN;
      fireEvent.scroll(el);
      expect(api().sticking()).toBe(true);
      cleanup();
    }
  });

  it("does not follow again when something else scrolls it to the end", () => {
    const api = mount();
    const { el } = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(el));
    fireEvent.wheel(el, { deltaY: -50 });
    el.scrollTop = 500;
    fireEvent.scroll(el);
    el.scrollTop = 600;
    fireEvent.scroll(el);
    expect(api().sticking()).toBe(false);
  });

  it("does not take a press on a row for the scrollbar", () => {
    const api = mount();
    const { el } = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(el));
    fireEvent.wheel(el, { deltaY: -50 });
    el.scrollTop = 500;
    fireEvent.scroll(el);
    fireEvent.pointerDown(el.firstElementChild as HTMLElement);
    el.scrollTop = 600;
    fireEvent.scroll(el);
    expect(api().sticking()).toBe(false);
  });

  it("says whether it is at the end, allowing for subpixel and negative distances", () => {
    const api = mount();
    const { el, metrics } = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(el));
    metrics.client = 400.6;
    fireEvent.scroll(el);
    expect(api().atEnd).toBe(true);
    el.scrollTop = 600 - AT_END_WITHIN - 1;
    fireEvent.scroll(el);
    expect(api().atEnd).toBe(false);
    el.scrollTop = 600 - AT_END_WITHIN;
    metrics.client = 400;
    fireEvent.scroll(el);
    expect(api().atEnd).toBe(true);
  });

  it("measures the end as soon as it has the scroller", () => {
    const api = mount();
    const { el } = fakeScroller(1000, 400, 100);
    act(() => api().scrollerRef(el));
    expect(api().atEnd).toBe(false);
  });

  it("measures the end again after growth it did not follow", () => {
    const api = mount();
    const { el, metrics } = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(el));
    fireEvent.wheel(el, { deltaY: -50 });
    metrics.height = 1300;
    grow();
    expect(api().atEnd).toBe(false);
  });

  it("turns Virtuoso's own following off and leaves its end margin at its default", () => {
    const { el } = fakeScroller(1000, 400, 600);
    virtuoso.scroller = el;
    render(<ConversationList items={[user(1, "x")]} running slots={{}} />);
    expect(virtuoso.props.followOutput).toBe(false);
    expect(virtuoso.props).not.toHaveProperty("atBottomThreshold");
    expect(AT_END_WITHIN).toBeLessThanOrEqual(8);
  });
});

describe("a minimised panel", () => {
  it("puts the conversation back where the person left it", () => {
    const api = mount();
    const { el, metrics } = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(el));
    el.scrollTop = 300;
    fireEvent.scroll(el);
    metrics.client = 0;
    el.scrollTop = 0;
    fireEvent.scroll(el);
    grow();
    metrics.client = 400;
    grow();
    expect(el.scrollTop).toBe(300);
    expect(api().sticking()).toBe(false);
  });

  it("leaves a place a list adjusted itself, while shown", () => {
    const api = mount();
    const { el } = fakeScroller(1000, 400, 600);
    act(() => api().scrollerRef(el));
    fireEvent.wheel(el, { deltaY: -10 });
    el.scrollTop = 300;
    fireEvent.scroll(el);
    el.scrollTop = 320;
    grow();
    expect(el.scrollTop).toBe(320);
  });
});

describe("a new approval", () => {
  it("is brought fully into view while the person is near the end, and then followed", () => {
    const { el, metrics } = fakeScroller(2000, 500, 1500);
    virtuoso.scroller = el;
    const { rerender } = render(<ConversationList items={[user(1, "Assign it")]} running slots={{}} />);
    rerender(<ConversationList items={[user(1, "Assign it"), approval(2)]} running slots={{}} />);
    expect(virtuoso.scrollToIndex).toEqual([{ index: 1, align: "end", behavior: "auto" }]);
    metrics.height = 2400;
    grow();
    expect(el.scrollTop).toBe(2400);
  });

  it("is brought into view when the person scrolled up less than a screen, and then followed", () => {
    const { el, metrics } = fakeScroller(2000, 500, 1100);
    virtuoso.scroller = el;
    const { rerender } = render(<ConversationList items={[user(1, "x")]} running slots={{}} />);
    fireEvent.wheel(el, { deltaY: -400 });
    rerender(<ConversationList items={[user(1, "x"), approval(2)]} running slots={{}} />);
    expect(virtuoso.scrollToIndex).toHaveLength(1);
    metrics.height = 2300;
    grow();
    expect(el.scrollTop).toBe(2300);
  });

  it("leaves a person reading more than a screen up where they are", () => {
    const { el } = fakeScroller(2000, 500, 900);
    virtuoso.scroller = el;
    const { rerender } = render(<ConversationList items={[user(1, "x")]} running slots={{}} />);
    fireEvent.wheel(el, { deltaY: -400 });
    rerender(<ConversationList items={[user(1, "x"), approval(2)]} running slots={{}} />);
    expect(virtuoso.scrollToIndex).toHaveLength(0);
    expect(el.scrollTop).toBe(900);
  });

  it("is new again in another thread with the same row id", () => {
    const { el } = fakeScroller(2000, 500, 1500);
    virtuoso.scroller = el;
    const { rerender } = render(<ConversationList items={[user(1, "x"), approval(2)]} running slots={{}} thread="a" />);
    rerender(<ConversationList items={[user(1, "x"), approval(2)]} running slots={{}} thread="b" />);
    expect(virtuoso.scrollToIndex).toHaveLength(2);
  });

  it("is shown without jumping past it when rows follow it", () => {
    const { el } = fakeScroller(2000, 500, 1500);
    virtuoso.scroller = el;
    render(<ConversationList items={[user(1, "x"), approval(2), user(3, "y")]} running slots={{}} />);
    expect(virtuoso.scrollToIndex).toEqual([{ index: 1, align: "end", behavior: "auto" }]);
    expect(el.scrollTop).toBe(1500);
  });

  it("is brought into view once, and never once answered", () => {
    const { el } = fakeScroller(2000, 500, 1500);
    virtuoso.scroller = el;
    const { rerender } = render(<ConversationList items={[user(1, "x"), approval(2)]} running slots={{}} />);
    expect(virtuoso.scrollToIndex).toHaveLength(1);
    rerender(<ConversationList items={[user(1, "x"), approval(2), user(3, "y")]} running slots={{}} />);
    expect(virtuoso.scrollToIndex).toHaveLength(1);
    rerender(<ConversationList items={[user(1, "x"), approval(2), user(3, "y"), approval(4, "answered")]} running slots={{}} />);
    expect(virtuoso.scrollToIndex).toHaveLength(1);
  });
});

describe("the button back to the end", () => {
  const css = readFileSync(resolve(__dirname, "../chat.css"), "utf-8");

  it("shows only while away from the end, and sticks again", () => {
    const { el } = fakeScroller(2000, 500, 1500);
    virtuoso.scroller = el;
    render(<ConversationList items={[user(1, "x"), user(2, "y")]} running={false} slots={{}} />);
    expect(screen.queryByRole("button", { name: "Jump to the end" })).toBeNull();
    fireEvent.wheel(el, { deltaY: -100 });
    el.scrollTop = 200;
    fireEvent.scroll(el);
    fireEvent.click(screen.getByRole("button", { name: "Jump to the end" }));
    expect(virtuoso.scrollToIndex).toEqual([{ index: 1, align: "end", behavior: "auto" }]);
    expect(el.scrollTop).toBe(2000);
    expect(screen.queryByRole("button", { name: "Jump to the end" })).toBeNull();
  });

  it("hides at the end even while not following, as after something else scrolled it there", () => {
    const { el } = fakeScroller(2000, 500, 1500);
    virtuoso.scroller = el;
    render(<ConversationList items={[user(1, "x"), user(2, "y")]} running={false} slots={{}} />);
    fireEvent.wheel(el, { deltaY: -100 });
    el.scrollTop = 1200;
    fireEvent.scroll(el);
    expect(screen.getByRole("button", { name: "Jump to the end" })).toBeTruthy();
    el.scrollTop = 1500.4;
    fireEvent.scroll(el);
    expect(screen.queryByRole("button", { name: "Jump to the end" })).toBeNull();
  });

  it("is a small round raised button centred above the composer", () => {
    const place = css.slice(css.indexOf(".igni-chat .scroll-to-bottom {"));
    expect(place.slice(0, place.indexOf("}"))).toMatch(/left: 50%;[\s\S]*transform: translateX\(-50%\)/);
    const look = css.slice(css.indexOf(".igni-chat .button.button--icon.scroll-to-bottom {"));
    const body = look.slice(0, look.indexOf("}"));
    expect(body).toContain("border-radius: 50%;");
    expect(body).toContain("background: var(--bg-surface);");
    expect(body).toContain("border: 1px solid var(--border);");
    expect(body).toContain("box-shadow:");
  });
});
