/** The widget panel's size as a person set it: its limits, and where it is kept between visits. */

/** Where the size is kept. */
export const PANEL_SIZE_KEY = "igni-chat-react:launcher";

/** The smallest the panel can be dragged to, in px. */
export const PANEL_MIN = Object.freeze({ width: 340, height: 400 });

/** The round button under the panel and the gap between them, in px. */
export const LAUNCHER_ROOM = 70;

/** How far one press of an arrow key resizes the panel, in px. */
export const RESIZE_STEP = 24;

/** A panel's width and height, in px. */
export interface PanelSize {
  /** The width in px. */
  width: number;
  /** The height in px. */
  height: number;
}

/** The edges a drag can start from: the panel's free side, its top, or the corner between them. */
export type PanelEdge = "side" | "top" | "corner";

/** The most the panel can take of a window this size, with the page margin `offset`. */
export function panelLimit(windowWidth: number, windowHeight: number, offset: number): PanelSize {
  return { width: windowWidth - 2 * offset, height: windowHeight - 2 * offset - LAUNCHER_ROOM };
}

/** `size` held between the smallest panel and `limit`; a window too small for the smallest wins. */
export function clampPanel(size: PanelSize, limit: PanelSize): PanelSize {
  const hold = (value: number, min: number, max: number) => Math.round(Math.min(Math.max(value, min), max));
  return {
    width: hold(size.width, PANEL_MIN.width, limit.width),
    height: hold(size.height, PANEL_MIN.height, limit.height),
  };
}

/** `size` after its `edge` moved `outX` px away from the panel's own corner and `outY` px up. */
export function movedEdge(size: PanelSize, edge: PanelEdge, outX: number, outY: number): PanelSize {
  return {
    width: edge === "top" ? size.width : size.width + outX,
    height: edge === "side" ? size.height : size.height + outY,
  };
}

/** The size the person left the panel at, or `null`; storage may hold anything. */
export function readPanelSize(): PanelSize | null {
  try {
    const kept = JSON.parse(localStorage.getItem(PANEL_SIZE_KEY) ?? "null") as Partial<PanelSize> | null;
    const fits = (value: unknown, min: number) => typeof value === "number" && Number.isFinite(value) && value >= min;
    if (kept && fits(kept.width, PANEL_MIN.width) && fits(kept.height, PANEL_MIN.height)) {
      return { width: kept.width!, height: kept.height! };
    }
  } catch {
    // Not readable: the host's size stands.
  }
  return null;
}

/** Keep the size for the next visit; `null` forgets it. */
export function keepPanelSize(size: PanelSize | null): void {
  try {
    if (size) localStorage.setItem(PANEL_SIZE_KEY, JSON.stringify(size));
    else localStorage.removeItem(PANEL_SIZE_KEY);
  } catch {
    // Not kept: it holds for as long as the page is open.
  }
}
