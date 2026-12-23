"use client";
/**
 * The terminal: the chat's shells as tabs, each a real terminal on igni's side
 * over the host's transport. Whether one may be opened is igni's to say; the
 * screen shows its answer, and follows it while it is open.
 */

import { useCallback, useEffect, useState } from "react";

import { PlusIcon } from "../Icons.js";
import { Button } from "../page/Button.js";
import { ErrorNote, Skeleton } from "../screens/parts.js";
import { ScreenFrame, type ScreenLook } from "../screens/ScreenFrame.js";
import { useWorkspaceAccess } from "../screens/useWorkspaceAccess.js";
import { readWorkspaceEvent } from "../screens/workspace.js";
import { TERMINAL_LABELS, type TerminalLabels } from "./labels.js";
import { TerminalManager } from "./terminalManager.js";
import { TerminalPane } from "./TerminalPane.js";
import type { TerminalTransport } from "./transport.js";
import { loadXterm, type Xterm } from "./xterm.js";
import { readXtermLook, watchTheme } from "./xtermTheme.js";

/** Which parts of the terminal a host shows. */
export interface TerminalFeatures {
  /** More than one shell: the button that opens another, and its keys. */
  tabs: boolean;
  /** The row of keys a touch keyboard lacks, on a touch screen. */
  keys: boolean;
}

/** The terminal's props: its transport, its text and its look. */
export interface TerminalProps extends ScreenLook {
  /** The way to igni's terminal RPCs, through the host's backend. Keep it the same object between renders. */
  transport: TerminalTransport;
  /** Take the keyboard as soon as the first shell is shown. */
  autoFocus?: boolean;
  /** Read what the shells print out to a screen reader. */
  screenReader?: boolean;
  /** Parts to leave out; every one is shown unless set to `false`. */
  features?: Partial<TerminalFeatures>;
  /** Text to replace. */
  labels?: Partial<TerminalLabels>;
}

/** The chat's terminals. */
export function Terminal({ transport, autoFocus = false, screenReader = false, features, labels, ...look }: TerminalProps) {
  const words = { ...TERMINAL_LABELS, ...labels };
  const [access, askAgain] = useWorkspaceAccess(transport, "terminal");
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [xterm, setXterm] = useState<Xterm | "failed" | null>(null);
  const [manager, setManager] = useState<TerminalManager | null>(null);
  // How often the chat went to another thread: each has its own shells.
  const [entered, setEntered] = useState(0);
  const open = access.state === "open";
  const tabs = features?.tabs !== false;

  const load = useCallback(() => void loadXterm().then(setXterm, () => setXterm("failed")), []);
  const loadAgain = () => {
    setXterm(null);
    load();
  };
  useEffect(() => {
    if (open) load();
  }, [open, load]);

  // The shells are igni's: the manager lives while they may be shown, and leaves them running.
  useEffect(() => {
    if (!open || !root || !xterm || xterm === "failed") return;
    const made = new TerminalManager(transport, { xterm, labels: words, look: readXtermLook(root), screenReader, autoFocus: autoFocus && entered === 0, tabs });
    const stop = transport.subscribe((event) => {
      if (readWorkspaceEvent(event)?.kind === "entered") setEntered((n) => n + 1);
      else made.message(event);
    });
    const unwatch = watchTheme(root, () => made.retheme(readXtermLook(root)));
    made.connected();
    setManager(made);
    return () => {
      unwatch();
      stop();
      made.dispose();
      setManager(null);
    };
  }, [open, root, xterm, transport, screenReader, tabs, entered]); // eslint-disable-line react-hooks/exhaustive-deps

  const body = () => {
    if (access.state === "closed") return <p className="igni-terminal-empty">{words.notAvailable}</p>;
    const failed = access.state === "failed" ? access.message : xterm === "failed" ? words.loadFailed : null;
    if (failed) {
      return (
        <div className="igni-terminal-empty">
          <ErrorNote>{failed}</ErrorNote>
          <Button size="sm" onClick={access.state === "failed" ? askAgain : loadAgain}>
            {words.tryAgain}
          </Button>
        </div>
      );
    }
    if (!manager) {
      return (
        <div className="igni-terminal-loading">
          <Skeleton label={words.opening} rows={2} />
        </div>
      );
    }
    return <TerminalPane manager={manager} labels={words} tabs={tabs} keys={features?.keys !== false} />;
  };

  return (
    <ScreenFrame
      title={words.title}
      {...look}
      className={["igni-terminal", look.className].filter(Boolean).join(" ")}
      actions={
        manager &&
        tabs && (
          <Button
            variant="icon"
            label={words.newTerminal}
            className="igni-screen-icon-button"
            icon={<PlusIcon />}
            onClick={() => manager.newTab()}
          />
        )
      }
    >
      {() => (
        <div ref={setRoot} className="igni-terminal-body">
          {body()}
        </div>
      )}
    </ScreenFrame>
  );
}
