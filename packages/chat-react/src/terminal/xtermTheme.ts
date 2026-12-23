/**
 * xterm's colours and font, read from the screen's own tokens, so the terminal
 * follows the host's theme, light and dark, rather than keeping a palette.
 */

import type { ITheme } from "@xterm/xterm";

/** Used when a token reads empty (chat.css not loaded). */
const FALLBACK = {
  background: "#1f1f1d",
  foreground: "#f0efea",
  accent: "#ee6138",
  font: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
};

/** What xterm is given of the theme. */
export interface XtermLook {
  theme: ITheme;
  fontFamily: string;
}

const HEX = /^#[0-9a-f]{6}$/i;

/** Any CSS colour as `#rrggbb`: a host's token may be `oklch()` or `color-mix()`, which xterm does not read. */
function hex(color: string, canvas: CanvasRenderingContext2D | null): string {
  if (HEX.test(color) || !canvas) return color;
  canvas.clearRect(0, 0, 1, 1);
  canvas.fillStyle = color;
  canvas.fillRect(0, 0, 1, 1);
  const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
}

function drawing(): CanvasRenderingContext2D | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  return canvas.getContext("2d", { willReadFrequently: true });
}

/** The terminal's look under the tokens in force at `root`. */
export function readXtermLook(root: HTMLElement): XtermLook {
  const style = getComputedStyle(root);
  const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  const raw = {
    background: token("--bg-inset", FALLBACK.background),
    foreground: token("--fg", FALLBACK.foreground),
    accent: token("--accent", FALLBACK.accent),
  };
  const canvas = Object.values(raw).every((color) => HEX.test(color)) ? null : drawing();
  const background = hex(raw.background, canvas);
  const foreground = hex(raw.foreground, canvas);
  const accent = hex(raw.accent, canvas);
  return {
    theme: {
      background,
      foreground,
      cursor: accent,
      cursorAccent: background,
      selectionBackground: HEX.test(accent) ? `${accent}55` : accent,
    },
    fontFamily: token("--font-mono", FALLBACK.font),
  };
}

/** Call `onChange` whenever the theme may have moved: an attribute that carries it changed on `root` or above. */
export function watchTheme(root: HTMLElement, onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  for (let at: HTMLElement | null = root; at; at = at.parentElement) {
    observer.observe(at, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
  }
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener?.("change", onChange);
  return () => {
    observer.disconnect();
    media?.removeEventListener?.("change", onChange);
  };
}
