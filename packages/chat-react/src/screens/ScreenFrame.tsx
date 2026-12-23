"use client";
/**
 * The frame the workflows, schedules and files screens share: the chat's
 * root class (so every `--igni-chat-*` token and both themes apply), a
 * header with the screen's title and actions, and the compact or full
 * layout picked from the frame's own width, as `<Chat>` picks its own.
 */

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { ChevronLeftIcon } from "../Icons.js";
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

/** A view opened from a screen's list, in the compact form: what the header calls it, and the way back. */
export interface ScreenNested {
  /** What is open, such as a file's name; the header shows it in place of the screen's title. */
  title: string;
  /** A second line under it, such as the file's folder. */
  subtitle?: string;
  /** The back button's accessible name. */
  backLabel: string;
  /** Goes back to the list. */
  onBack: () => void;
}

/** Where a host's own header takes a screen's nested view (`<ChatLauncher>`'s does), so a panel never shows two ways back. */
export const ScreenNestedContext = createContext<((nested: ScreenNested | null) => void) | null>(null);

/** A part of the frame, or how to draw it for the compact or the full form. */
export type PerLayout<T> = T | ((compact: boolean) => T);

function forLayout<T>(part: PerLayout<T>, compact: boolean): T {
  return typeof part === "function" ? (part as (compact: boolean) => T)(compact) : part;
}

/** The frame's props: its look, title, header tabs and actions, and what it holds. */
export interface ScreenFrameProps extends ScreenLook {
  /** The screen's heading, also its accessible name. */
  title: string;
  /** Controls drawn at the right of the header (or in the host's header, through `ScreenActionsContext`). */
  actions?: PerLayout<ReactNode>;
  /** Tabs drawn beside the title, as the portal places them; a nested view hides them. */
  tabs?: PerLayout<ReactNode>;
  /** The view opened from the list, which the header then names with one button back; `null` or left out for none. */
  nested?: PerLayout<ScreenNested | null | undefined>;
  /** Hears the keys pressed in the screen, its header and its actions, wherever a host draws those. */
  onKeyDown?: (event: KeyboardEvent, compact: boolean) => void;
  /** The screen's body, given whether the frame is compact. */
  children: (compact: boolean) => ReactNode;
}

/** Tells the host's header what is nested here, and takes it back when nothing is; returns whether the host shows it. */
function useHostedNested(nested: ScreenNested | null): boolean {
  const host = useContext(ScreenNestedContext);
  const back = useRef(nested?.onBack);
  back.current = nested?.onBack;
  const title = nested?.title;
  const subtitle = nested?.subtitle;
  const backLabel = nested?.backLabel;
  useMeasure(() => {
    if (!host || title === undefined || backLabel === undefined) return;
    host({ title, subtitle, backLabel, onBack: () => back.current?.() });
    return () => host(null);
  }, [host, title, subtitle, backLabel]);
  return Boolean(host);
}

/** A screen's root: the chat's tokens and theme, a header, and a body that knows its layout. */
export function ScreenFrame({ title, actions, tabs, nested, onKeyDown, children, theme, tokens, layout = "auto", className }: ScreenFrameProps) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const compact = isCompact(layout, useElementWidth(root));
  const elsewhere = useContext(ScreenActionsContext);
  const inner = forLayout(nested, compact) ?? null;
  const hosted = useHostedNested(inner);
  const controls = forLayout(actions, compact);
  const beside = inner ? null : forLayout(tabs, compact);
  return (
    <section
      ref={setRoot}
      className={["igni-chat", "igni-screen", className].filter(Boolean).join(" ")}
      data-theme={theme}
      data-layout={compact ? "compact" : "full"}
      style={tokenStyle(tokens)}
      aria-label={title}
      onKeyDown={onKeyDown && ((e) => onKeyDown(e, compact))}
    >
      <header className="igni-screen-head" data-tabs={beside ? "" : undefined} data-nested={inner ? "" : undefined}>
        {inner && !hosted && (
          <button type="button" className="igni-screen-back" aria-label={inner.backLabel} onClick={inner.onBack}>
            <ChevronLeftIcon />
          </button>
        )}
        <div className="igni-screen-titles">
          {inner ? (
            <div className="igni-screen-nested">
              <h2 className="igni-screen-title">{inner.title}</h2>
              {inner.subtitle && <p className="igni-screen-under">{inner.subtitle}</p>}
            </div>
          ) : (
            <h2 className="igni-screen-title">{title}</h2>
          )}
          {beside}
        </div>
        {controls && !elsewhere && <div className="igni-screen-actions">{controls}</div>}
      </header>
      {controls && elsewhere && createPortal(<span className="igni-chat igni-screen-actions igni-screen-actions--hosted">{controls}</span>, elsewhere)}
      <div className="igni-screen-body">{children(compact)}</div>
    </section>
  );
}
