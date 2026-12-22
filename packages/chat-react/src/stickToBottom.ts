/**
 * Keeping the conversation at its end while the person reads there: content
 * that grows after layout (a card filling in, an image loading) is followed
 * as long as the person has not scrolled up themselves.
 */

import { useCallback, useEffect, useMemo, useRef } from "react";

/** Within this many px of the end, the person is reading the end. */
export const AT_END_WITHIN = 48;

/** How far the scroller is from its end, in px. */
export function distanceFromEnd(scroller: HTMLElement): number {
  return Math.max(0, scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight);
}

/** What `useStickToBottom` hands back: where it listens, and how to stick again. */
export interface StickToBottom {
  /** Give it the scrolling element (Virtuoso's `scrollerRef`). */
  scrollerRef: (element: HTMLElement | Window | null) => void;
  /** Whether the person is reading the end, as of their last scroll. */
  sticking: () => boolean;
  /** Stick again and go to the end, such as after "Jump to the end". */
  stick: () => void;
  /** The scrolling element, once given. */
  scroller: () => HTMLElement | null;
}

/** Follows the scroller's end while the person has not scrolled away from it, including content that grows after layout. */
export function useStickToBottom(): StickToBottom {
  const scroller = useRef<HTMLElement | null>(null);
  const sticking = useRef(true);

  const toEnd = useCallback(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const onScroll = useCallback((event: Event) => {
    // Only a scroll moves the person; content growing fires none.
    sticking.current = distanceFromEnd(event.currentTarget as HTMLElement) <= AT_END_WITHIN;
  }, []);

  const observer = useRef<ResizeObserver | null>(null);
  const scrollerRef = useCallback(
    (element: HTMLElement | Window | null) => {
      scroller.current?.removeEventListener("scroll", onScroll);
      observer.current?.disconnect();
      observer.current = null;
      const el = element instanceof HTMLElement ? element : null;
      scroller.current = el;
      if (!el) return;
      el.addEventListener("scroll", onScroll, { passive: true });
      if (typeof ResizeObserver === "undefined") return;
      observer.current = new ResizeObserver(() => {
        if (sticking.current) toEnd();
      });
      observer.current.observe(el);
      for (const child of Array.from(el.children)) observer.current.observe(child);
    },
    [onScroll, toEnd],
  );

  useEffect(
    () => () => {
      observer.current?.disconnect();
      scroller.current?.removeEventListener("scroll", onScroll);
    },
    [onScroll],
  );

  const stick = useCallback(() => {
    sticking.current = true;
    toEnd();
  }, [toEnd]);

  return useMemo(
    () => ({ scrollerRef, sticking: () => sticking.current, stick, scroller: () => scroller.current }),
    [scrollerRef, stick],
  );
}
