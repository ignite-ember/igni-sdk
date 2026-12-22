/**
 * igni's chat as a site widget: a round button in a corner of the page that
 * opens the chat in a small panel above it, a full-screen sheet on a phone.
 * The panel holds an ordinary `<Chat>` in its compact layout; the theme
 * tokens and `theme` given to it dress the button and the panel too.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { Chat, ChatBarContext, type ChatProps } from "./Chat.js";
import { ChatBubbleIcon, ChevronDownIcon, CloseIcon, IgniMark, MinimiseIcon } from "./Icons.js";
import { tokenStyle } from "./tokens.js";

/** Which corner of the page the launcher sits in. */
export type ChatLauncherPosition = "bottom-right" | "bottom-left";

/** The widget's chat, its corner, its panel's size and header, and whether it is open. */
export interface ChatLauncherProps {
  /** The chat in the panel: every `<Chat>` prop; `layout` is `compact` unless given. */
  chat: ChatProps;
  /** The panel's heading; "igni" by default. */
  title?: ReactNode;
  /** A line under the title, such as "Replies in a minute". */
  subtitle?: ReactNode;
  /** Drawn before the title and over the home page's greeting, such as the host's logo; igni's mark by default. */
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
  /** Called when the person closes the panel with ×; closing also clears the conversation on screen. */
  onClose?: () => void;
  /** Marks the launcher with a dot while the panel is shut, for a reply the person has not seen. */
  unread?: boolean;
  /** The launcher's icon in place of the speech bubble. */
  launcherIcon?: ReactNode;
  /** The launcher's accessible name; "Open chat" by default. */
  launcherLabel?: string;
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
}: ChatLauncherProps) {
  const [own, setOwn] = useState(defaultOpen);
  const open = controlled ?? own;
  // The chat mounts on first open and stays mounted while minimised; × unmounts it.
  const [mounted, setMounted] = useState(open);
  const panel = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  const [bar, setBar] = useState<HTMLSpanElement | null>(null);
  const mark = avatar ?? <IgniMark />;
  const panelId = useId();
  const titleId = useId();

  const change = (next: boolean) => {
    if (controlled === undefined) setOwn(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);

  useEffect(() => {
    if (open && !wasOpen.current) {
      panel.current?.querySelector<HTMLTextAreaElement>(".composer-input")?.focus();
    } else if (!open && wasOpen.current) {
      launcher.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  const close = () => {
    setMounted(false);
    change(false);
    onClose?.();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented) {
      e.preventDefault();
      change(false);
    }
  };

  return (
    <div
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
          hidden={!open}
          onKeyDown={onKeyDown}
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
              <Chat layout="compact" mark={<span className="chat-home-mark-disc">{mark}</span>} {...chat} />
            </ChatBarContext.Provider>
          </div>
        </div>
      )}
      <button
        ref={launcher}
        type="button"
        className="igni-chat-launcher-button"
        aria-label={launcherLabel}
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
        {unread && !open && (
          <span className="igni-chat-launcher-unread" role="status" aria-label="New messages" />
        )}
      </button>
    </div>
  );
}
