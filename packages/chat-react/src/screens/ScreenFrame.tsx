"use client";
/**
 * The frame the workflows, schedules and files screens share: the chat's
 * root class (so every `--igni-chat-*` token and both themes apply), a
 * header with the screen's title and actions, and the compact or full
 * layout picked from the frame's own width, as `<Chat>` picks its own.
 */

import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { tokenStyle, type ChatTokens } from "../tokens.js";

/** How a screen lays itself out: `auto` follows its own width, `compact` is the narrow form, `full` the wide one. */
export type ScreenLayout = "auto" | "compact" | "full";

/** Below this width (px) an `auto` screen takes its compact form. */
export const SCREEN_COMPACT_BELOW = 640;

/** What every screen takes for its look: theme, tokens, layout and an extra class. */
export interface ScreenLook {
  /** `light` or `dark`; left out, the host's `[data-theme]` decides. */
  theme?: "light" | "dark";
  /** The chat's theme tokens, written on the screen's root. */
  tokens?: Partial<ChatTokens>;
  /** `compact` stacks list and detail; `auto` (the default) does so below 640px. */
  layout?: ScreenLayout;
  /** A class for the screen's root, beside `igni-chat igni-screen`. */
  className?: string;
}

/** A layout effect in the browser; on a server, where React warns about one, an effect that never runs. */
const useMeasure = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** The element's width, kept current and first read before it is painted; 0 until measured (and where there is no `ResizeObserver`). */
export function useElementWidth(element: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useMeasure(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return width;
}

/** Whether a screen of this layout and width takes its compact form. */
export function isCompact(layout: ScreenLayout, width: number): boolean {
  return layout === "compact" || (layout === "auto" && width > 0 && width < SCREEN_COMPACT_BELOW);
}

/** Where a host's own header takes a screen's actions (`<ChatLauncher>` provides its panel header's); `null` keeps them in the screen's header. */
export const ScreenActionsContext = createContext<HTMLElement | null>(null);

/** The frame's props: its look, title, header tabs and actions, and what it holds. */
export interface ScreenFrameProps extends ScreenLook {
  /** The screen's heading, also its accessible name. */
  title: string;
  /** Controls drawn at the right of the header (or in the host's header, through `ScreenActionsContext`). */
  actions?: ReactNode;
  /** Tabs drawn beside the title, as the portal places them. */
  tabs?: ReactNode;
  /** The screen's body, given whether the frame is compact. */
  children: (compact: boolean) => ReactNode;
}

/** A screen's root: the chat's tokens and theme, a header, and a body that knows its layout. */
export function ScreenFrame({ title, actions, tabs, children, theme, tokens, layout = "auto", className }: ScreenFrameProps) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const compact = isCompact(layout, useElementWidth(root));
  const elsewhere = useContext(ScreenActionsContext);
  return (
    <section
      ref={setRoot}
      className={["igni-chat", "igni-screen", className].filter(Boolean).join(" ")}
      data-theme={theme}
      data-layout={compact ? "compact" : "full"}
      style={tokenStyle(tokens)}
      aria-label={title}
    >
      <header className="igni-screen-head" data-tabs={tabs ? "" : undefined}>
        <div className="igni-screen-titles">
          <h2 className="igni-screen-title">{title}</h2>
          {tabs}
        </div>
        {actions && !elsewhere && <div className="igni-screen-actions">{actions}</div>}
      </header>
      {actions && elsewhere && createPortal(<span className="igni-chat igni-screen-actions igni-screen-actions--hosted">{actions}</span>, elsewhere)}
      <div className="igni-screen-body">{children(compact)}</div>
    </section>
  );
}
