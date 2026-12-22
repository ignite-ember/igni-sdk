/**
 * Keeping the conversation at its end while the person reads there: content
 * that grows (new rows, a streaming answer, a card filling in, an image
 * loading) is followed until the person moves up themselves, and followed
 * again once their own move brings them back to the end. This is the only
 * following: Virtuoso's own is off, since it follows growth from a stale
 * idea of the bottom. While the list is hidden (a minimised panel) its place is
 * kept and put back.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/** Within this many px of the end, the person is at the end. */
export const AT_END_WITHIN = 8;

/** Keys that move a scroller up. */
const UP_KEYS = new Set(["PageUp", "Home", "ArrowUp"]);

/** Keys that move a scroller down. */
const DOWN_KEYS = new Set(["PageDown", "End", "ArrowDown", " "]);

/** How far the scroller is from its end, in px. */
export function distanceFromEnd(scroller: HTMLElement): number {
  return Math.max(0, scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight);
}

/** What `useStickToBottom` hands back: where it listens, and how to stick again. */
export interface StickToBottom {
  /** Give it the scrolling element (Virtuoso's `scrollerRef`). */
  scrollerRef: (element: HTMLElement | Window | null) => void;
  /** Whether the person is reading the end. */
  sticking: () => boolean;
  /** Whether the scroller is at its end now (within `AT_END_WITHIN`), for the button back to it. */
  atEnd: boolean;
  /** Stick again and go to the end, such as after "Jump to the end". */
  stick: () => void;
  /** The scrolling element, once given. */
  scroller: () => HTMLElement | null;
}

/** Follows the scroller's end until the person moves up, including content that grows after layout. */
export function useStickToBottom(): StickToBottom {
  const scroller = useRef<HTMLElement | null>(null);
  const sticking = useRef(true);
  const follows = useCallback((value: boolean) => {
    sticking.current = value;
  }, []);
  /** The way the person last moved the scroller themselves; only their own move down brings following back. */
  const intent = useRef<"up" | "down" | null>(null);
  const moved = useCallback(
    (way: "up" | "down") => {
      intent.current = way;
      if (way === "up") follows(false);
    },
    [follows],
  );
  const [atEnd, setAtEnd] = useState(true);
  const measure = useCallback((el: HTMLElement) => setAtEnd(distanceFromEnd(el) <= AT_END_WITHIN), []);
  /** The last place the person (or this hook) left the scroller, while it was shown. */
  const lastTop = useRef(0);

  const toEnd = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  }, []);

  const onScroll = useCallback((event: Event) => {
    const el = event.currentTarget as HTMLElement;
    // Hidden, a scroller reads 0 everywhere: not the person's doing.
    if (el.clientHeight === 0) return;
    const atEndNow = distanceFromEnd(el) <= AT_END_WITHIN;
    // Up and away from the end; a shrink that clamps it at the end is no move of the person's.
    if (el.scrollTop < lastTop.current - 1 && !atEndNow) follows(false);
    // Back at the end by their own move: follow again. Virtuoso's own scrolls carry no intent.
    else if (atEndNow && intent.current === "down") follows(true);
    lastTop.current = el.scrollTop;
    measure(el);
  }, [measure, follows]);
  const onWheel = useCallback((event: WheelEvent) => {
    if (event.deltaY < 0) moved("up");
    else if (event.deltaY > 0) moved("down");
  }, [moved]);
  const touchY = useRef<number | null>(null);
  const onTouchStart = useCallback((event: TouchEvent) => {
    touchY.current = event.touches[0]?.clientY ?? null;
  }, []);
  const onTouchMove = useCallback((event: TouchEvent) => {
    const y = event.touches[0]?.clientY;
    // A finger moving down drags the content down: the person goes up.
    if (y !== undefined && touchY.current !== null && y !== touchY.current) moved(y > touchY.current ? "up" : "down");
    touchY.current = y ?? touchY.current;
  }, [moved]);
  const onKey = useCallback((event: KeyboardEvent) => {
    if (UP_KEYS.has(event.key)) moved("up");
    else if (DOWN_KEYS.has(event.key)) moved("down");
  }, [moved]);
  // A press on the scroller itself is its scrollbar: whatever the drag does is the person's.
  const onPointerDown = useCallback(
    (event: PointerEvent) => {
      if (event.target === event.currentTarget) intent.current = "down";
    },
    [],
  );

  const observer = useRef<ResizeObserver | null>(null);
  const detach = useCallback(() => {
    const el = scroller.current;
    el?.removeEventListener("scroll", onScroll);
    el?.removeEventListener("wheel", onWheel);
    el?.removeEventListener("touchstart", onTouchStart);
    el?.removeEventListener("touchmove", onTouchMove);
    el?.removeEventListener("keydown", onKey);
    el?.removeEventListener("pointerdown", onPointerDown);
    observer.current?.disconnect();
    observer.current = null;
  }, [onScroll, onWheel, onTouchStart, onTouchMove, onKey, onPointerDown]);

  const scrollerRef = useCallback(
    (element: HTMLElement | Window | null) => {
      detach();
      const el = element instanceof HTMLElement ? element : null;
      scroller.current = el;
      if (!el) return;
      lastTop.current = el.scrollTop;
      measure(el);
      el.addEventListener("scroll", onScroll, { passive: true });
      el.addEventListener("wheel", onWheel, { passive: true });
      el.addEventListener("touchstart", onTouchStart, { passive: true });
      el.addEventListener("touchmove", onTouchMove, { passive: true });
      el.addEventListener("keydown", onKey);
      el.addEventListener("pointerdown", onPointerDown);
      if (typeof ResizeObserver === "undefined") return;
      let hidden = false;
      observer.current = new ResizeObserver(() => {
        if (el.clientHeight === 0) {
          hidden = true;
          return;
        }
        if (sticking.current) toEnd();
        // Shown again after being hidden: back where the person was.
        else if (hidden) el.scrollTop = lastTop.current;
        hidden = false;
        measure(el);
      });
      observer.current.observe(el);
      // Virtuoso's first child is a fixed viewport; what grows (the item list, the footer) is inside it.
      for (const child of Array.from(el.querySelectorAll(":scope > *, :scope > * > *"))) observer.current.observe(child);
    },
    [detach, onScroll, onWheel, onTouchStart, onTouchMove, onKey, toEnd, measure],
  );

  useEffect(() => detach, [detach]);

  const stick = useCallback(() => {
    follows(true);
    toEnd();
    if (scroller.current) measure(scroller.current);
  }, [toEnd, measure, follows]);

  return useMemo(
    () => ({ scrollerRef, sticking: () => sticking.current, atEnd, stick, scroller: () => scroller.current }),
    [scrollerRef, stick, atEnd],
  );
}
