"use client";
/**
 * igni's chat as a site widget: a round button in a corner of the page that
 * opens the chat in a small panel above it, a full-screen sheet on a phone.
 * The panel can be dragged to any size or made to fill the window, and holds an
 * ordinary `<Chat>`, compact until the panel is wide enough; the theme
 * tokens and `theme` given to it dress the button and the panel too.
 */

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { Chat, ChatBarContext, COMPACT_BELOW, type ChatProps } from "./Chat.js";
import {
  clampPanel,
  keepPanelSize,
  movedEdge,
  panelLimit,
  readPanelSize,
  RESIZE_STEP,
  type PanelEdge,
  type PanelSize,
} from "./panelSize.js";
import { ScreenActionsContext, ScreenNestedContext, useElementWidth, type ScreenNested } from "./screens/ScreenFrame.js";
import {
  ChatBubbleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  CloseIcon,
  IgniMark,
  MaximiseIcon,
  MinimiseIcon,
  MoreIcon,
  RestoreIcon,
} from "./Icons.js";
import { tokenStyle } from "./tokens.js";

/** Which corner of the page the launcher sits in. */
export type ChatLauncherPosition = "bottom-right" | "bottom-left";

/** Below this window width (px) the panel is a full-screen sheet. */
export const SHEET_BELOW = 480;

/** How long the panel takes to shut, in ms; × clears the conversation after it. */
export const EXIT_MS = 160;

/** One more view in the panel, beside the chat: its name and what it shows. */
export interface ChatLauncherTab {
  /** Stable id of the view, unique among the panel's views. */
  id: string;
  /** The view's name, as the ⋯ menu and the header show it. */
  label: string;
  /** Drawn before the name in the ⋯ menu, such as `<FolderIcon />`. */
  icon?: ReactNode;
  /** What the view shows: the host's own element, such as `<Workflows … />`; its layout follows the panel's width. */
  content: ReactNode;
}

/** The id of the chat's own view when the panel has more views. */
export const CHAT_TAB = "chat";

/** The widget's chat, its corner, its panel's size and header, and whether it is open. */
export interface ChatLauncherProps {
  /** The chat in the panel: every `<Chat>` prop; `layout` follows the panel's width unless given. */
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
  /** Whether the person can drag the panel to another size, kept in their browser, and have it fill the window; `true` by default. A phone's sheet always fills the window. */
  resizable?: boolean;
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
  /** More views beside the chat, picked from the header's ⋯ menu; left out, the panel holds the chat alone and has no menu. */
  tabs?: readonly ChatLauncherTab[];
  /** The chat view's name in the menu; "Chat" by default. */
  chatTabLabel?: string;
  /** The view open first: `chat` (the default) or one of `tabs`' ids. */
  defaultTab?: string;
  /** Called with the view's id when the person opens another view. */
  onTabChange?: (id: string) => void;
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
  resizable = true,
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  onClose,
  unread = false,
  launcherIcon,
  launcherLabel = "Open chat",
  closeLabel = "Hide chat",
  tabs,
  chatTabLabel = "Chat",
  defaultTab = CHAT_TAB,
  onTabChange,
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
  // The size the person dragged the panel to; read after the first render, so a server draws the same page.
  const [size, setSize] = useState<PanelSize | null>(null);
  const [filling, setFilling] = useState(false);
  const [panelElement, setPanelElement] = useState<HTMLDivElement | null>(null);
  const takePanel = useCallback((el: HTMLDivElement | null) => {
    panel.current = el;
    setPanelElement(el);
  }, []);
  const roomy = useElementWidth(panelElement) >= COMPACT_BELOW;
  const canResize = resizable && !sheet;
  const filled = canResize && filling;
  const shown = (resizable && size) || { width, height };
  const mark = avatar ?? <IgniMark />;
  const panelId = useId();
  const titleId = useId();
  const menuId = useId();
  const hasTabs = Boolean(tabs && tabs.length > 0);
  const tabIds = hasTabs ? [CHAT_TAB, ...tabs!.map((t) => t.id)] : [CHAT_TAB];
  const [tab, setTab] = useState(defaultTab);
  const current = tabIds.includes(tab) ? tab : CHAT_TAB;
  // A tab's screen mounts on first visit and stays, so it keeps what the person did there.
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set([current]));
  const more = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const items = useRef(new Map<string, HTMLButtonElement>());
  const [menuOpen, setMenuOpen] = useState(false);
  // Each view's own place in the header, for the actions its screen hosts there.
  const [slots, setSlots] = useState<Readonly<Record<string, HTMLElement>>>({});
  const slotRefs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  // One stable callback per view, so React does not detach and reattach it on every render.
  const slotRef = (id: string) => {
    let ref = slotRefs.current.get(id);
    if (!ref) {
      ref = (el: HTMLElement | null) =>
        setSlots((known) => {
          if (el ? known[id] === el : !(id in known)) return known;
          const next = { ...known };
          if (el) next[id] = el;
          else delete next[id];
          return next;
        });
      slotRefs.current.set(id, ref);
    }
    return ref;
  };
  // What each view has opened from its list; the header then names that, with the one way back.
  const [nested, setNested] = useState<Readonly<Record<string, ScreenNested | null>>>({});
  const nestedSetters = useRef(new Map<string, (view: ScreenNested | null) => void>());
  const nestedSetter = (id: string) => {
    let set = nestedSetters.current.get(id);
    if (!set) {
      set = (view) => setNested((known) => ({ ...known, [id]: view }));
      nestedSetters.current.set(id, set);
    }
    return set;
  };
  const labelOf = (id: string) => (id === CHAT_TAB ? chatTabLabel : (tabs?.find((t) => t.id === id)?.label ?? id));

  const hasIcons = Boolean(tabs?.some((t) => t.icon));
  const iconOf = (id: string) => (id === CHAT_TAB ? <ChatBubbleIcon size={15} /> : tabs?.find((t) => t.id === id)?.icon);

  // Which way the last switch went: into a view, or back to the chat; it picks the panel body's entrance.
  const [nav, setNav] = useState<"forward" | "back" | undefined>(undefined);

  const showTab = (id: string) => {
    if (id !== current) setNav(id === CHAT_TAB ? "back" : "forward");
    setTab(id);
    setVisited((seen) => (seen.has(id) ? seen : new Set([...seen, id])));
    if (id !== current) onTabChange?.(id);
  };

  const openMenu = () => setMenuOpen(true);
  const closeMenu = (refocus: boolean) => {
    setMenuOpen(false);
    if (refocus) more.current?.focus();
  };
  const pickView = (id: string) => {
    showTab(id);
    closeMenu(true);
  };

  // The menu takes the focus on its checked view when it opens.
  useEffect(() => {
    if (menuOpen) items.current.get(current)?.focus();
  }, [menuOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // A press anywhere outside the menu and its button closes it.
  useEffect(() => {
    if (!menuOpen) return;
    const onPress = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && (menu.current?.contains(target) || more.current?.contains(target))) return;
      setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPress);
    return () => document.removeEventListener("pointerdown", onPress);
  }, [menuOpen]);

  const onMoreKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      openMenu();
    }
  };

  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const ids = tabIds;
    const focused = ids.findIndex((id) => items.current.get(id) === document.activeElement);
    const at = focused < 0 ? ids.indexOf(current) : focused;
    let next = -1;
    if (e.key === "ArrowDown") next = (at + 1) % ids.length;
    else if (e.key === "ArrowUp") next = (at - 1 + ids.length) % ids.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = ids.length - 1;
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
      return;
    } else if (e.key === "Tab") {
      closeMenu(false);
      return;
    }
    if (next < 0) return;
    e.preventDefault();
    items.current.get(ids[next])?.focus();
  };

  const change = useCallback(
    (next: boolean) => {
      wantsClear.current = false;
      if (controlled === undefined) setOwn(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );

  useEffect(() => setSize(readPanelSize()), []);

  const settle = (next: PanelSize | null) => {
    setSize(next);
    keepPanelSize(next);
  };
  const limit = () => panelLimit(window.innerWidth, window.innerHeight, offset);

  // A drag writes the size straight to the root, so the chat is not drawn again at every move; letting go keeps it.
  const startResize = (edge: PanelEdge) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !root.current) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const { style } = root.current;
    const from = clampPanel(shown, limit());
    const outward = position === "bottom-left" ? 1 : -1;
    let next = from;
    const write = (at: PanelSize) => {
      style.setProperty("--launcher-w", `${at.width}px`);
      style.setProperty("--launcher-h", `${at.height}px`);
    };
    const move = (at: PointerEvent) => {
      next = clampPanel(movedEdge(from, edge, (at.clientX - e.clientX) * outward, e.clientY - at.clientY), limit());
      write(next);
    };
    const end = (at: PointerEvent) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      delete root.current?.dataset.resizing;
      if (at.type === "pointercancel") write(shown);
      else if (next.width !== from.width || next.height !== from.height) settle(next);
    };
    handle.setPointerCapture?.(e.pointerId);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    root.current.dataset.resizing = edge;
  };

  const onResizeKey = (e: ReactKeyboardEvent<HTMLElement>) => {
    const outward = position === "bottom-left" ? 1 : -1;
    const x = e.key === "ArrowRight" ? outward : e.key === "ArrowLeft" ? -outward : 0;
    const y = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
    if (!x && !y) return;
    e.preventDefault();
    settle(clampPanel(movedEdge(clampPanel(shown, limit()), "corner", x * RESIZE_STEP, y * RESIZE_STEP), limit()));
  };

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
      const target = current === CHAT_TAB ? panel.current?.querySelector<HTMLTextAreaElement>(".composer-input") : more.current;
      target?.focus();
    } else if (!open && wasOpen.current) {
      const active = document.activeElement;
      if (!active || active === document.body || panel.current?.contains(active)) launcher.current?.focus();
    }
    wasOpen.current = open;
    if (!open) setMenuOpen(false);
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

  const inner = current === CHAT_TAB ? null : (nested[current] ?? null);
  const under = inner ? (inner.subtitle ?? labelOf(current)) : current === CHAT_TAB ? subtitle : title;

  const name = open ? closeLabel : unread ? `${launcherLabel}, new messages` : launcherLabel;

  return (
    <div
      ref={root}
      className={`igni-chat-launcher igni-chat-launcher--${position}${open ? " igni-chat-launcher--open" : ""}${filled ? " igni-chat-launcher--filled" : ""}`}
      data-theme={chat.theme}
      style={{
        ...tokenStyle(chat.tokens),
        ["--launcher-offset" as string]: `${offset}px`,
        ["--launcher-w" as string]: `${shown.width}px`,
        ["--launcher-h" as string]: `${shown.height}px`,
      }}
    >
      {(open || mounted) && (
        <div
          ref={takePanel}
          id={panelId}
          className="igni-chat-launcher-panel"
          role="dialog"
          aria-labelledby={titleId}
          aria-modal={sheet ? true : undefined}
          data-nav={nav}
          hidden={!open}
        >
          <header className="igni-chat-launcher-head">
            <span ref={setBar} className="igni-chat-launcher-bar" hidden={current !== CHAT_TAB} />
            {current === CHAT_TAB ? (
              <span className="igni-chat-launcher-avatar">{mark}</span>
            ) : (
              <button
                type="button"
                className="igni-chat-launcher-action igni-chat-launcher-back"
                aria-label={inner ? inner.backLabel : `Back to ${chatTabLabel}`}
                onClick={() => (inner ? inner.onBack() : showTab(CHAT_TAB))}
              >
                <ChevronLeftIcon />
              </button>
            )}
            <div key={`${current}/${inner?.title ?? ""}`} className="igni-chat-launcher-titles">
              <div id={titleId} className="igni-chat-launcher-title">
                {inner ? inner.title : current === CHAT_TAB ? title : labelOf(current)}
              </div>
              {under && <div className="igni-chat-launcher-subtitle">{under}</div>}
            </div>
            {tabs?.map((t) => (
              <span key={t.id} ref={slotRef(t.id)} className="igni-chat-launcher-view-actions" hidden={current !== t.id} />
            ))}
            {hasTabs && (
              <span className="igni-chat-launcher-more">
                <button
                  ref={more}
                  type="button"
                  className="igni-chat-launcher-action"
                  aria-label="Views"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-controls={menuOpen ? menuId : undefined}
                  onClick={() => (menuOpen ? closeMenu(false) : openMenu())}
                  onKeyDown={onMoreKey}
                >
                  <MoreIcon />
                </button>
                {menuOpen && (
                  <div ref={menu} id={menuId} className="igni-chat-launcher-menu" role="menu" aria-label="Views" onKeyDown={onMenuKey}>
                    {tabIds.map((id) => (
                      <button
                        key={id}
                        ref={(el) => {
                          if (el) items.current.set(id, el);
                          else items.current.delete(id);
                        }}
                        type="button"
                        role="menuitemradio"
                        aria-checked={id === current}
                        tabIndex={id === current ? 0 : -1}
                        className="igni-chat-launcher-menu-item"
                        onClick={() => pickView(id)}
                      >
                        {hasIcons && (
                          <span className="igni-chat-launcher-menu-icon" aria-hidden="true">
                            {iconOf(id)}
                          </span>
                        )}
                        <span className="igni-chat-launcher-menu-name">{labelOf(id)}</span>
                        <span className="igni-chat-launcher-menu-check" aria-hidden="true">
                          {id === current && <CheckIcon />}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </span>
            )}
            {canResize && (
              <button
                type="button"
                className="igni-chat-launcher-action"
                aria-label={filled ? "Restore chat size" : "Expand chat"}
                onClick={() => setFilling(!filled)}
              >
                {filled ? <RestoreIcon /> : <MaximiseIcon />}
              </button>
            )}
            <button type="button" className="igni-chat-launcher-action" aria-label="Minimise chat" onClick={() => change(false)}>
              <MinimiseIcon />
            </button>
            <button type="button" className="igni-chat-launcher-action" aria-label="Close chat" onClick={close}>
              <CloseIcon />
            </button>
          </header>
          <div
            className="igni-chat-launcher-body"
            hidden={current !== CHAT_TAB}
          >
            <ChatBarContext.Provider value={bar}>
              <Chat key={generation} layout={roomy ? "auto" : "compact"} mark={<span className="chat-home-mark-disc">{mark}</span>} {...chat} />
            </ChatBarContext.Provider>
          </div>
          {tabs?.map(
            (t) =>
              visited.has(t.id) && (
                <div
                  key={t.id}
                  className="igni-chat-launcher-body igni-chat-launcher-screen"
                  hidden={current !== t.id}
                >
                  <ScreenActionsContext.Provider value={slots[t.id] ?? null}>
                    <ScreenNestedContext.Provider value={nestedSetter(t.id)}>{t.content}</ScreenNestedContext.Provider>
                  </ScreenActionsContext.Provider>
                </div>
              ),
          )}
          {canResize && !filled && (
            <>
              <div className="igni-chat-launcher-resize" data-edge="top" onPointerDown={startResize("top")} onDoubleClick={() => settle(null)} />
              <div className="igni-chat-launcher-resize" data-edge="side" onPointerDown={startResize("side")} onDoubleClick={() => settle(null)} />
              <button
                type="button"
                className="igni-chat-launcher-resize"
                data-edge="corner"
                aria-label="Resize chat with the arrow keys"
                onPointerDown={startResize("corner")}
                onDoubleClick={() => settle(null)}
                onKeyDown={onResizeKey}
              />
            </>
          )}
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
