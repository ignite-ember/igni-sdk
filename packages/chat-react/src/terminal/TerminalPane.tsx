"use client";
/** The open terminals: their tabs, the shown one's screen, and what a person can do when it ended or failed. */

import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "../page/Button.js";
import { ClosableTabs, tabId } from "../screens/ClosableTabs.js";
import { Skeleton } from "../screens/parts.js";
import type { TerminalLabels } from "./labels.js";
import type { TerminalManager } from "./terminalManager.js";
import { TouchKeys } from "./TouchKeys.js";

/** How long a resize settles before igni is told the new size. */
export const RESIZE_DEBOUNCE_MS = 120;

/** The pane's props. */
export interface TerminalPaneProps {
  /** The chat's terminals. */
  manager: TerminalManager;
  /** Every word shown. */
  labels: TerminalLabels;
  /** Whether several terminals may be open. */
  tabs: boolean;
  /** Whether a touch screen gets the keys its keyboard lacks. */
  keys: boolean;
}

/** The chat's terminals, one shown. */
export function TerminalPane({ manager, labels, tabs, keys }: TerminalPaneProps) {
  const snap = useSyncExternalStore(manager.subscribe, manager.snapshot, manager.snapshot);
  const host = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState(false);
  const id = useId();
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
      {tabs && snap.tabs.length > 0 && (
        <ClosableTabs
          id={id}
          label={labels.terminals}
          closeLabel={labels.close}
          value={active ? String(active.key) : null}
          tabs={snap.tabs.map((t) => ({
            key: String(t.key),
            label: t.label,
            note: t.phase.kind === "exited" ? labels.exited : undefined,
            title: t.phase.kind === "open" ? t.phase.cwd : undefined,
          }))}
          onChange={(key, pointer) => manager.activate(Number(key), pointer)}
          onClose={(key) => manager.closeTab(Number(key))}
        />
      )}
      {active ? (
        <div
          ref={host}
          className="igni-terminal-host"
          role={tabs ? "tabpanel" : "group"}
          id={`${id}-panel`}
          aria-labelledby={tabs ? tabId(id, String(active.key)) : undefined}
          aria-label={tabs ? undefined : labels.title}
          aria-describedby={`${id}-leave`}
        />
      ) : (
        <div className="igni-terminal-empty">
          <p>{labels.empty}</p>
          <Button size="sm" onClick={() => manager.newTab()}>
            {labels.newTerminal}
          </Button>
        </div>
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
      {active && keys && <TouchKeys manager={manager} labels={labels} />}
    </>
  );
}
