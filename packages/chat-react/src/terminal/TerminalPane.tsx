"use client";
/** The shown terminal's screen, and what a person can do when it ended or failed. */

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { TerminalIcon } from "../Icons.js";
import { Button } from "../page/Button.js";
import { tabId } from "../screens/ClosableTabs.js";
import { ScreenState, Skeleton } from "../screens/parts.js";
import type { TerminalLabels } from "./labels.js";
import type { TerminalManager, TerminalsSnapshot } from "./terminalManager.js";
import { TouchKeys } from "./TouchKeys.js";

/** How long a resize settles before igni is told the new size. */
export const RESIZE_DEBOUNCE_MS = 120;

/** The pane's props. */
export interface TerminalPaneProps {
  /** The chat's terminals. */
  manager: TerminalManager;
  /** What they are doing now. */
  snap: TerminalsSnapshot;
  /** The start of the element ids, which the row of tabs shares. */
  id: string;
  /** Every word shown. */
  labels: TerminalLabels;
  /** Whether the header shows the row of tabs, whose panel this is. */
  tabbed: boolean;
  /** Whether a touch screen gets the keys its keyboard lacks. */
  keys: boolean;
}

/** The chat's shown terminal. */
export function TerminalPane({ manager, snap, id, labels, tabbed, keys }: TerminalPaneProps) {
  const host = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState(false);
  const active = snap.tabs.find((t) => t.key === snap.activeKey) ?? null;
  const hasActive = active !== null;

  useLayoutEffect(() => {
    if (host.current) manager.attach(host.current);
  }, [manager, snap.activeKey]);

  // The host's size moves with the panel, and is nothing while the panel shows another view.
  useEffect(() => {
    const el = host.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      manager.attach(el);
      clearTimeout(timer);
      timer = setTimeout(() => manager.settle(), RESIZE_DEBOUNCE_MS);
    });
    observer.observe(el);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [manager, hasActive]);

  // A key typed into the shell is the shell's: Escape must not shut the panel
  // around it. The Tab that leaves the terminal goes on, as xterm left it alone.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const keep = (e: KeyboardEvent) => {
      setHint(false);
      if (e.key !== "Tab" || e.defaultPrevented) e.stopPropagation();
    };
    // A Tab released here is one that was pressed elsewhere: the keyboard came in.
    const arrived = (e: KeyboardEvent) => {
      if (e.key === "Tab") setHint(true);
    };
    const left = () => setHint(false);
    el.addEventListener("keydown", keep);
    el.addEventListener("keyup", arrived, true);
    el.addEventListener("focusout", left);
    return () => {
      el.removeEventListener("keydown", keep);
      el.removeEventListener("keyup", arrived, true);
      el.removeEventListener("focusout", left);
    };
  }, [hasActive]);

  if (!snap.ready) {
    return (
      <div className="igni-terminal-loading">
        <Skeleton label={labels.opening} rows={2} />
      </div>
    );
  }

  const phase = active?.phase;
  return (
    <>
      {active ? (
        <div
          ref={host}
          className="igni-terminal-host"
          data-entered={hint || undefined}
          role={tabbed ? "tabpanel" : "group"}
          id={`${id}-panel`}
          aria-labelledby={tabbed ? tabId(id, String(active.key)) : undefined}
          aria-label={tabbed ? undefined : labels.title}
          aria-describedby={`${id}-leave`}
        />
      ) : (
        <ScreenState icon={<TerminalIcon size={28} />} title={labels.empty}>
          <Button size="sm" onClick={() => manager.newTab()}>
            {labels.newTerminal}
          </Button>
        </ScreenState>
      )}
      <span id={`${id}-leave`} className="igni-terminal-leave" data-shown={hint || undefined}>
        {labels.leaveHint}
      </span>
      {active && !snap.online && (
        <p className="igni-terminal-notice" role="status">
          {labels.reconnecting}
        </p>
      )}
      {snap.notice && (
        <p className="igni-terminal-notice" role="status">
          {snap.notice}
        </p>
      )}
      {active && phase?.kind === "failed" && (
        <div className="igni-terminal-notice" role="status">
          <span>{phase.message}</span>
          {!phase.final && (
            <Button size="sm" onClick={() => manager.restart(active.key)}>
              {labels.tryAgain}
            </Button>
          )}
        </div>
      )}
      {active && phase?.kind === "exited" && snap.online && (
        <div className="igni-terminal-notice" role="status">
          <span>{labels.restartHint}</span>
          <Button size="sm" onClick={() => manager.restart(active.key)}>
            {labels.newShell}
          </Button>
        </div>
      )}
      {active && keys && <TouchKeys manager={manager} ctrl={snap.ctrl} labels={labels} />}
    </>
  );
}
