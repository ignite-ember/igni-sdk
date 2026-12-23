"use client";
/**
 * Tabs a person opens and closes: terminals and files. Drawn as igni's portal
 * draws its tabs, in one row that scrolls sideways, each with a × of its own.
 * The arrow keys, Home and End move along the row, Delete closes the tab.
 */

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

import { CloseIcon } from "../Icons.js";
import { useSlidingFill } from "./useSlidingFill.js";

/** One open tab. */
export interface ClosableTab {
  /** Unique in the row; also part of the tab's element id. Any text: a path will do. */
  key: string;
  /** Its name. */
  label: string;
  /** Shown before the name. */
  icon?: ReactNode;
  /** A quiet word after the name, such as "exited". */
  note?: string;
  /** The tooltip: a path, a folder. */
  title?: string;
}

/** The row's props. */
export interface ClosableTabsProps {
  /** The open tabs, in order. */
  tabs: readonly ClosableTab[];
  /** The key of the tab that is shown. */
  value: string | null;
  /** The row's accessible name. */
  label: string;
  /** Names a tab's × . */
  closeLabel: (name: string) => string;
  /** The start of each tab's element id, and of its panel's (`<id>-panel`). */
  id: string;
  /** A tab was chosen; `pointer` when by a press rather than by the arrow keys. */
  onChange: (key: string, pointer: boolean) => void;
  /** A tab's × , or Delete on it, was pressed. */
  onClose: (key: string) => void;
}

/** The element id of a tab in the row called `id`; a key with a space in it would read as two ids. */
export function tabId(id: string, key: string): string {
  return `${id}-tab-${encodeURIComponent(key)}`;
}

/** A row of tabs that can be closed. */
export function ClosableTabs({ tabs, value, label, closeLabel, id, onChange, onClose }: ClosableTabsProps) {
  const row = useRef<HTMLDivElement>(null);
  const items = useRef(new Map<string, HTMLDivElement>());
  const chosen = () => (value === null ? undefined : items.current.get(value));
  const fill = useSlidingFill(row, chosen, [value, tabs.map((t) => `${t.key} ${t.label} ${t.note ?? ""}`).join("|")]);

  // Only the row scrolls: `scrollIntoView` would move the host's page as well.
  useEffect(() => {
    const [box, tab] = [row.current?.getBoundingClientRect(), chosen()?.getBoundingClientRect()];
    if (!row.current || !box || !tab) return;
    if (tab.left < box.left) row.current.scrollLeft -= box.left - tab.left;
    else if (tab.right > box.right) row.current.scrollLeft += tab.right - box.right;
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  // The neighbour takes the focus before the tab goes, so the keyboard is not lost with it.
  const close = (at: number) => {
    items.current.get((tabs[at + 1] ?? tabs[at - 1])?.key)?.querySelector<HTMLElement>("[role=tab]")?.focus();
    onClose(tabs[at].key);
  };

  const go = (at: number) => {
    const next = tabs[at];
    if (!next) return;
    onChange(next.key, false);
    items.current.get(next.key)?.querySelector<HTMLElement>("[role=tab]")?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, at: number) => {
    const last = tabs.length - 1;
    if (e.key === "ArrowRight") go(at === last ? 0 : at + 1);
    else if (e.key === "ArrowLeft") go(at === 0 ? last : at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(last);
    else if (e.key === "Delete") close(at);
    else return;
    e.preventDefault();
  };

  return (
    <div ref={row} className="igni-tabs" data-sliding={fill ? "" : undefined}>
      {fill && <span className="igni-screen-tab-fill" aria-hidden="true" style={fill} />}
      {/* A tablist may hold only tabs, and each × sits beside its tab: the list owns the tabs by id. */}
      <div className="igni-tabs-list" role="tablist" aria-label={label} aria-owns={tabs.map((t) => tabId(id, t.key)).join(" ") || undefined} />
      {tabs.map((tab, at) => {
        const shown = tab.key === value;
        return (
          <div
            key={tab.key}
            ref={(el) => {
              if (el) items.current.set(tab.key, el);
              else items.current.delete(tab.key);
            }}
            className="igni-tab"
            data-active={shown || undefined}
          >
            <button
              type="button"
              role="tab"
              id={tabId(id, tab.key)}
              className="igni-tab-name"
              aria-selected={shown}
              aria-controls={shown ? `${id}-panel` : undefined}
              tabIndex={shown || (value === null && at === 0) ? 0 : -1}
              title={tab.title}
              onClick={() => onChange(tab.key, true)}
              onKeyDown={(e) => onKeyDown(e, at)}
            >
              {tab.icon}
              <span className="igni-tab-text">{tab.label}</span>
              {tab.note && <span className="igni-tab-note">{tab.note}</span>}
            </button>
            <button type="button" className="igni-tab-close" aria-label={closeLabel(tab.label)} title={closeLabel(tab.label)} onClick={() => close(at)}>
              <CloseIcon size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
