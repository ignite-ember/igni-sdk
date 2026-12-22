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
  const el = document.createElement("div");
  el.appendChild(document.createElement("div"));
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
    expect(observers[0].targets).toEqual([el, el.firstElementChild]);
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
    fireEvent.scroll(el);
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
    fireEvent.scroll(el);
    rerender(<ConversationList items={[user(1, "x"), approval(2)]} running slots={{}} />);
    expect(virtuoso.scrollToIndex).toHaveLength(0);
    expect(el.scrollTop).toBe(900);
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
    const { el } = fakeScroller(2000, 500, 200);
    virtuoso.scroller = el;
    render(<ConversationList items={[user(1, "x"), user(2, "y")]} running={false} slots={{}} />);
    expect(screen.queryByRole("button", { name: "Jump to the end" })).toBeNull();
    act(() => virtuoso.atBottom?.(false));
    fireEvent.scroll(el);
    fireEvent.click(screen.getByRole("button", { name: "Jump to the end" }));
    expect(virtuoso.scrollToIndex).toEqual([{ index: 1, align: "end", behavior: "auto" }]);
    expect(el.scrollTop).toBe(2000);
    act(() => virtuoso.atBottom?.(true));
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
