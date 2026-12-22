"use client";
/**
 * igni's chat as a site widget: a round button in a corner of the page that
 * opens the chat in a small panel above it, a full-screen sheet on a phone.
 * The panel holds an ordinary `<Chat>` in its compact layout; the theme
 * tokens and `theme` given to it dress the button and the panel too.
 */

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { Chat, ChatBarContext, type ChatProps } from "./Chat.js";
import { ChatBubbleIcon, ChevronDownIcon, CloseIcon, IgniMark, MinimiseIcon } from "./Icons.js";
import { tokenStyle } from "./tokens.js";

/** Which corner of the page the launcher sits in. */
export type ChatLauncherPosition = "bottom-right" | "bottom-left";

/** Below this window width (px) the panel is a full-screen sheet. */
export const SHEET_BELOW = 480;

/** How long the panel takes to shut, in ms; × clears the conversation after it. */
export const EXIT_MS = 160;

/** The widget's chat, its corner, its panel's size and header, and whether it is open. */
export interface ChatLauncherProps {
  /** The chat in the panel: every `<Chat>` prop; `layout` is `compact` unless given. */
  chat: ChatProps;
  /** The panel's heading; "igni" by default. */
  title?: ReactNode;
  /** A line under the title, such as "Replies in a minute". */
  subtitle?: ReactNode;
  /** Drawn before the title, and over the home page's greeting unless `chat.mark` is given; igni's mark by default. */
  avatar?: ReactNode;
  /** The corner; `bottom-right` by default. */
  position?: ChatLauncherPosition;
  /** The distance from the page's edges, in px; 20 by default. */
  offset?: number;
  /** The panel's width in px, at most the window's less the margins; 400 by default. */
  width?: number;
  /** The panel's height in px, at most the window's less the margins; 640 by default. */
  height?: number;
  /** Open or not, when the host keeps the state (with `onOpenChange`). */
  open?: boolean;
  /** Open on first render, when the launcher keeps the state itself. */
  defaultOpen?: boolean;
  /** Called with the new state when the person opens, minimises or closes the panel. */
  onOpenChange?: (open: boolean) => void;
  /** Called when the person closes the panel with ×; once it has shut, the conversation on screen is cleared. */
  onClose?: () => void;
  /** Marks the launcher while the panel is shut, for a reply the person has not seen; its name says so too. */
  unread?: boolean;
  /** The launcher's icon in place of the speech bubble. */
  launcherIcon?: ReactNode;
  /** The launcher's accessible name while the panel is shut; "Open chat" by default. */
  launcherLabel?: string;
  /** The launcher's accessible name while the panel is open; "Hide chat" by default. */
  closeLabel?: string;
}

/** Whether the window is narrower than the sheet breakpoint, kept current. */
function useSheet(): boolean {
  const query = `(max-width: ${SHEET_BELOW - 1}px)`;
  const [sheet, setSheet] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.(query).matches));
  useEffect(() => {
    const list = typeof window !== "undefined" ? window.matchMedia?.(query) : undefined;
    if (!list) return;
    const update = () => setSheet(list.matches);
    update();
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, [query]);
  return sheet;
}

/** The elements Tab reaches inside `root`, in order. */
function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => !el.closest("[inert]") && !el.closest("[hidden]"));
}

/** A corner button that opens `<Chat>` in a panel: minimise keeps the conversation, × closes it. */
export function ChatLauncher({
  chat,
  title = "igni",
  subtitle,
  avatar,
  position = "bottom-right",
  offset = 20,
  width = 400,
  height = 640,
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  onClose,
  unread = false,
  launcherIcon,
  launcherLabel = "Open chat",
  closeLabel = "Hide chat",
}: ChatLauncherProps) {
  const [own, setOwn] = useState(defaultOpen);
  const open = controlled ?? own;
  // The chat mounts on first open and stays mounted; × starts it afresh (a new key).
  const [mounted, setMounted] = useState(open);
  const [generation, setGeneration] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  const wantsClear = useRef(false);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [bar, setBar] = useState<HTMLSpanElement | null>(null);
  const sheet = useSheet();
  const mark = avatar ?? <IgniMark />;
  const panelId = useId();
  const titleId = useId();

  const change = useCallback(
    (next: boolean) => {
      wantsClear.current = false;
      if (controlled === undefined) setOwn(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );

  const close = () => {
    change(false);
    wantsClear.current = true;
    onClose?.();
  };

  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);

  // × clears the conversation once the panel has shut; reopened sooner, it clears then.
  useEffect(() => {
    if (!open && wantsClear.current) {
      wantsClear.current = false;
      clearTimer.current = setTimeout(() => {
        clearTimer.current = null;
        setGeneration((g) => g + 1);
      }, EXIT_MS);
    } else if (open && clearTimer.current) {
      clearTimeout(clearTimer.current);
      clearTimer.current = null;
      setGeneration((g) => g + 1);
    }
  }, [open]);
  useEffect(() => () => void (clearTimer.current && clearTimeout(clearTimer.current)), []);

  // Focus: into the composer on open; back to the launcher on shut, unless it went elsewhere.
  useEffect(() => {
    if (open && !wasOpen.current) {
      panel.current?.querySelector<HTMLTextAreaElement>(".composer-input")?.focus();
    } else if (!open && wasOpen.current) {
      const active = document.activeElement;
      if (!active || active === document.body || panel.current?.contains(active)) launcher.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  // Escape shuts the panel from anywhere in the widget, or with nothing focused;
  // on a phone the sheet also keeps Tab inside itself.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as Node | null;
      const ours = target === document.body || target === document.documentElement || Boolean(target && root.current?.contains(target));
      if (e.key === "Escape") {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !ours) return;
        e.preventDefault();
        change(false);
      } else if (e.key === "Tab" && sheet && panel.current) {
        const list = focusables(panel.current);
        if (list.length === 0) return;
        const first = list[0];
        const last = list[list.length - 1];
        const active = document.activeElement;
        if (!panel.current.contains(active)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, sheet, change]);

  // The sheet covers the page: the page underneath does not scroll.
  useEffect(() => {
    if (!open || !sheet) return;
    const body = document.body;
    const before = body.style.overflow;
    body.style.overflow = "hidden";
    return () => {
      body.style.overflow = before;
    };
  }, [open, sheet]);

  const name = open ? closeLabel : unread ? `${launcherLabel}, new messages` : launcherLabel;

  return (
    <div
      ref={root}
      className={`igni-chat-launcher igni-chat-launcher--${position}${open ? " igni-chat-launcher--open" : ""}`}
      data-theme={chat.theme}
      style={{
        ...tokenStyle(chat.tokens),
        ["--launcher-offset" as string]: `${offset}px`,
        ["--launcher-w" as string]: `${width}px`,
        ["--launcher-h" as string]: `${height}px`,
      }}
    >
      {(open || mounted) && (
        <div
          ref={panel}
          id={panelId}
          className="igni-chat-launcher-panel"
          role="dialog"
          aria-labelledby={titleId}
          aria-modal={sheet ? true : undefined}
          hidden={!open}
        >
          <header className="igni-chat-launcher-head">
            <span ref={setBar} className="igni-chat-launcher-bar" />
            <span className="igni-chat-launcher-avatar">{mark}</span>
            <div className="igni-chat-launcher-titles">
              <div id={titleId} className="igni-chat-launcher-title">
                {title}
              </div>
              {subtitle && <div className="igni-chat-launcher-subtitle">{subtitle}</div>}
            </div>
            <button type="button" className="igni-chat-launcher-action" aria-label="Minimise chat" onClick={() => change(false)}>
              <MinimiseIcon />
            </button>
            <button type="button" className="igni-chat-launcher-action" aria-label="Close chat" onClick={close}>
              <CloseIcon />
            </button>
          </header>
          <div className="igni-chat-launcher-body">
            <ChatBarContext.Provider value={bar}>
              <Chat key={generation} layout="compact" mark={<span className="chat-home-mark-disc">{mark}</span>} {...chat} />
            </ChatBarContext.Provider>
          </div>
        </div>
      )}
      <button
        ref={launcher}
        type="button"
        className="igni-chat-launcher-button"
        aria-label={name}
        aria-expanded={open}
        aria-controls={open || mounted ? panelId : undefined}
        onClick={() => change(!open)}
      >
        <span className="igni-chat-launcher-icon igni-chat-launcher-icon--closed" aria-hidden="true">
          {launcherIcon ?? <ChatBubbleIcon />}
        </span>
        <span className="igni-chat-launcher-icon igni-chat-launcher-icon--open" aria-hidden="true">
          <ChevronDownIcon />
        </span>
        {unread && !open && <span className="igni-chat-launcher-unread" aria-hidden="true" />}
      </button>
    </div>
  );
}
