/**
 * The chat's theme: the `--igni-chat-*` CSS custom properties that every
 * colour, font, corner and space in `chat.css` reads. A host sets them in its
 * own CSS (`.igni-chat { --igni-chat-accent: #0a66ff }`, on the element or an
 * ancestor) or with `<Chat tokens>`, which writes them on the chat's root.
 */

import type { CSSProperties } from "react";

/** The chat's theme tokens. Each left out keeps igni's look for the theme in use. */
export interface ChatTokens {
  /** Buttons, links, the focus ring and the accents (`--igni-chat-accent`). */
  accent: string;
  /** The accent under the pointer (`--igni-chat-accent-hover`). */
  accentHover: string;
  /** The page behind the conversation (`--igni-chat-bg`). */
  bg: string;
  /** Cards and the composer (`--igni-chat-surface`). */
  surface: string;
  /** What rises above a surface: hovers, menus and the person's own messages (`--igni-chat-raised`). */
  raised: string;
  /** What sinks below the page: code blocks and wells (`--igni-chat-inset`). */
  inset: string;
  /** Body text (`--igni-chat-text`). */
  text: string;
  /** Secondary text: labels, timestamps, placeholders (`--igni-chat-muted`). */
  muted: string;
  /** The quietest text: hints and disabled states (`--igni-chat-faint`). */
  faint: string;
  /** Lines and outlines (`--igni-chat-border`). */
  border: string;
  /** Done and allowed (`--igni-chat-success`). */
  success: string;
  /** The main buttons, such as Allow once (igni's own is the text colour), and the composer's round Send and Stop (the accent unless set) (`--igni-chat-primary`). */
  primary: string;
  /** Text and icons on a main button; igni's own is the page colour (`--igni-chat-on-primary`). */
  onPrimary: string;
  /** Errors and refusals (`--igni-chat-danger`). */
  danger: string;
  /** Waiting on someone, and warnings (`--igni-chat-warning`). */
  warning: string;
  /** The interface font, a CSS font-family list (`--igni-chat-font`). */
  font: string;
  /** The font of code and tool arguments (`--igni-chat-font-mono`). */
  fontMono: string;
  /** The corner radius of cards and the composer, a CSS length; smaller corners scale with it (`--igni-chat-radius`). */
  radius: string;
  /** A spacing multiplier: `1` is igni's, `0.85` is tighter, `1.2` roomier (`--igni-chat-density`). */
  density: number;
}

/** Each token's CSS custom property. */
export const TOKEN_PROPERTIES: Readonly<Record<keyof ChatTokens, string>> = Object.freeze({
  accent: "--igni-chat-accent",
  accentHover: "--igni-chat-accent-hover",
  bg: "--igni-chat-bg",
  surface: "--igni-chat-surface",
  raised: "--igni-chat-raised",
  inset: "--igni-chat-inset",
  text: "--igni-chat-text",
  muted: "--igni-chat-muted",
  faint: "--igni-chat-faint",
  border: "--igni-chat-border",
  primary: "--igni-chat-primary",
  onPrimary: "--igni-chat-on-primary",
  success: "--igni-chat-success",
  danger: "--igni-chat-danger",
  warning: "--igni-chat-warning",
  font: "--igni-chat-font",
  fontMono: "--igni-chat-font-mono",
  radius: "--igni-chat-radius",
  density: "--igni-chat-density",
});

/** `tokens` as the inline style that sets them; those left out are not set. */
export function tokenStyle(tokens?: Partial<ChatTokens>): CSSProperties | undefined {
  if (!tokens) return undefined;
  const style: Record<string, string> = {};
  for (const [key, value] of Object.entries(tokens) as [keyof ChatTokens, string | number | undefined][]) {
    if (value !== undefined && value !== "") style[TOKEN_PROPERTIES[key]] = String(value);
  }
  return Object.keys(style).length > 0 ? (style as CSSProperties) : undefined;
}
