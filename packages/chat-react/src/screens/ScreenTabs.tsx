"use client";
/**
 * Tabs as igni's portal draws them (its `HeaderTabs`): text tabs beside the
 * screen's title, faint until chosen, the chosen one on a raised fill, each
 * with an optional count pill. An ARIA tablist: the arrow keys, Home and End
 * move along it and choose as they go, and only the chosen tab is in the
 * Tab order. On a narrow screen the row wraps, as the portal's does. The
 * raised fill slides from one tab to the next, and a count changing pops.
 */

import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

/** A layout effect in the browser; nothing on a server render. */
const useIsomorphicLayoutEffect = typeof window === "undefined" ? () => undefined : useLayoutEffect;

/** One tab: its value, its name, and an optional count. */
export interface ScreenTab<V extends string> {
  /** What choosing the tab sets. */
  value: V;
  /** The tab's name. */
  label: string;
  /** A number shown in a pill beside the name. */
  count?: number;
}

/** A tab row's props: the tabs, the chosen one, what choosing does, and the row's name. */
export interface ScreenTabsProps<V extends string> {
  /** The tabs, in order. */
  tabs: readonly ScreenTab<V>[];
  /** The chosen tab's value. */
  value: V;
  /** Called with a tab's value when it is chosen. */
  onChange: (value: V) => void;
  /** The row's accessible name. */
  label: string;
  /** The id of what the tabs filter, for `aria-controls`. */
  controls?: string;
}

/** A row of tabs in igni's portal style. */
export function ScreenTabs<V extends string>({ tabs, value, onChange, label, controls }: ScreenTabsProps<V>) {
  const buttons = useRef(new Map<V, HTMLButtonElement>());
  const row = useRef<HTMLDivElement>(null);
  const [fill, setFill] = useState<CSSProperties | null>(null);

  // The sliding fill follows the chosen tab, and the row as it wraps or resizes.
  useIsomorphicLayoutEffect(() => {
    const place = () => {
      const tab = buttons.current.get(value);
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
  }, [value, tabs.length]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.findIndex((t) => t.value === value);
    const last = tabs.length - 1;
    const next =
      e.key === "ArrowRight" ? (at + 1) % tabs.length
      : e.key === "ArrowLeft" ? (at - 1 + tabs.length) % tabs.length
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : -1;
    if (next < 0) return;
    e.preventDefault();
    const tab = tabs[next];
    onChange(tab.value);
    buttons.current.get(tab.value)?.focus();
  };

  return (
    <div ref={row} className="igni-screen-tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown} data-sliding={fill ? "" : undefined}>
      {fill && <span className="igni-screen-tab-fill" aria-hidden="true" style={fill} />}
      {tabs.map((t) => {
        const chosen = t.value === value;
        return (
          <button
            key={t.value}
            ref={(el) => {
              if (el) buttons.current.set(t.value, el);
              else buttons.current.delete(t.value);
            }}
            type="button"
            role="tab"
            className="igni-screen-tab"
            aria-selected={chosen}
            aria-controls={controls}
            tabIndex={chosen ? 0 : -1}
            onClick={() => onChange(t.value)}
          >
            {t.label}
            {t.count !== undefined && (
              <span key={t.count} className="igni-screen-count-pill">
                {t.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
