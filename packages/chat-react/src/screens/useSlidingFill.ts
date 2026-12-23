"use client";
/** Where a tab row's raised fill sits: on the chosen tab, and with it as the row wraps, scrolls or resizes. */

import { useLayoutEffect, useState, type CSSProperties, type DependencyList, type RefObject } from "react";

/** A layout effect in the browser; nothing on a server render. */
const useIsomorphicLayoutEffect = typeof window === "undefined" ? () => undefined : useLayoutEffect;

/** The fill's place inside `row`, over the element `chosen` answers; `null` while neither has a size. */
export function useSlidingFill(
  row: RefObject<HTMLElement | null>,
  chosen: () => HTMLElement | undefined,
  deps: DependencyList,
): CSSProperties | null {
  const [fill, setFill] = useState<CSSProperties | null>(null);
  useIsomorphicLayoutEffect(() => {
    const place = () => {
      const tab = chosen();
      if (!tab || tab.offsetWidth === 0) return setFill(null);
      setFill({
        width: tab.offsetWidth,
        height: tab.offsetHeight,
        transform: `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`,
      });
    };
    place();
    if (typeof ResizeObserver === "undefined" || !row.current) return;
    const observer = new ResizeObserver(place);
    observer.observe(row.current);
    return () => observer.disconnect();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return fill;
}
