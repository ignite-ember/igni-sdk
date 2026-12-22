/**
 * Keeping the conversation at its end while the person reads there: content
 * that grows after layout (a card filling in, an image loading) is followed
 * until the person moves up themselves, and followed again once they are
 * back at the end. While the list is hidden (a minimised panel) its place is
 * kept and put back.
 */

import { useCallback, useEffect, useMemo, useRef } from "react";

/** Within this many px of the end, the person is at the end. */
export const AT_END_WITHIN = 8;

/** Keys that move a scroller up. */
const UP_KEYS = new Set(["PageUp", "Home", "ArrowUp"]);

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
  /** Stick again and go to the end, such as after "Jump to the end". */
  stick: () => void;
  /** The scrolling element, once given. */
  scroller: () => HTMLElement | null;
}

/** Follows the scroller's end until the person moves up, including content that grows after layout. */
export function useStickToBottom(): StickToBottom {
  const scroller = useRef<HTMLElement | null>(null);
  const sticking = useRef(true);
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
    if (el.scrollTop < lastTop.current - 1) sticking.current = false;
    else if (distanceFromEnd(el) <= AT_END_WITHIN) sticking.current = true;
    lastTop.current = el.scrollTop;
  }, []);
  const onWheel = useCallback((event: WheelEvent) => {
    if (event.deltaY < 0) sticking.current = false;
  }, []);
  const touchY = useRef<number | null>(null);
  const onTouchStart = useCallback((event: TouchEvent) => {
    touchY.current = event.touches[0]?.clientY ?? null;
  }, []);
  const onTouchMove = useCallback((event: TouchEvent) => {
    const y = event.touches[0]?.clientY;
    // A finger moving down drags the content down: the person goes up.
    if (y !== undefined && touchY.current !== null && y > touchY.current) sticking.current = false;
    touchY.current = y ?? touchY.current;
  }, []);
  const onKey = useCallback((event: KeyboardEvent) => {
    if (UP_KEYS.has(event.key)) sticking.current = false;
  }, []);

  const observer = useRef<ResizeObserver | null>(null);
  const detach = useCallback(() => {
    const el = scroller.current;
    el?.removeEventListener("scroll", onScroll);
    el?.removeEventListener("wheel", onWheel);
    el?.removeEventListener("touchstart", onTouchStart);
    el?.removeEventListener("touchmove", onTouchMove);
    el?.removeEventListener("keydown", onKey);
    observer.current?.disconnect();
    observer.current = null;
  }, [onScroll, onWheel, onTouchStart, onTouchMove, onKey]);

  const scrollerRef = useCallback(
    (element: HTMLElement | Window | null) => {
      detach();
      const el = element instanceof HTMLElement ? element : null;
      scroller.current = el;
      if (!el) return;
      lastTop.current = el.scrollTop;
      el.addEventListener("scroll", onScroll, { passive: true });
      el.addEventListener("wheel", onWheel, { passive: true });
      el.addEventListener("touchstart", onTouchStart, { passive: true });
      el.addEventListener("touchmove", onTouchMove, { passive: true });
      el.addEventListener("keydown", onKey);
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
      });
      observer.current.observe(el);
      for (const child of Array.from(el.children)) observer.current.observe(child);
    },
    [detach, onScroll, onWheel, onTouchStart, onTouchMove, onKey, toEnd],
  );

  useEffect(() => detach, [detach]);

  const stick = useCallback(() => {
    sticking.current = true;
    toEnd();
  }, [toEnd]);

  return useMemo(
    () => ({ scrollerRef, sticking: () => sticking.current, stick, scroller: () => scroller.current }),
    [scrollerRef, stick],
  );
}
