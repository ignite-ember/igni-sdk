"use client";
/** Inline SVG icons — UI chrome never uses emoji glyphs. The ones the chat draws,
 *  copied from igni-app (`components/Icons.tsx`). */

import type { ReactNode } from "react";

interface IconProps {
  size?: number;
}

const strokeProps = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

function Svg({ size = 16, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0 }}
      {...strokeProps}
    >
      {children}
    </svg>
  );
}

/** A folder: the project's files. */
export function FolderIcon({ size = 13 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M1.8 4.2c0-.7.5-1.2 1.2-1.2h2.6l1.5 1.6h5.9c.7 0 1.2.5 1.2 1.2v6c0 .7-.5 1.2-1.2 1.2H3c-.7 0-1.2-.5-1.2-1.2v-7.6z" />
    </Svg>
  );
}

export function CloseIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </Svg>
  );
}

export function ArrowUpIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 13V3M3.8 7.2L8 3l4.2 4.2" />
    </Svg>
  );
}

export function StopIcon({ size = 12 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0 }}
    >
      <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" />
    </svg>
  );
}

/** Down to the latest: a stroked arrow, the chat's scroll-to-latest. */
export function ArrowDownIcon({ size = 16 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0, fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }}
    >
      <path d="M8 3v9.5M3.8 8.3L8 12.5l4.2-4.2" />
    </svg>
  );
}

/** Right-pointing chevron; rotate via the host element (e.g.
 * `.tool-chevron.open`) or the `down` prop. */
export function ChevronIcon({
  size = 10,
  down = false,
  up = false,
}: IconProps & { down?: boolean; up?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{
        display: "block",
        flexShrink: 0,
        transform: down ? "rotate(90deg)" : up ? "rotate(-90deg)" : undefined,
      }}
      {...strokeProps}
      strokeWidth={2}
    >
      <path d="M5.5 2.8L10.7 8l-5.2 5.2" />
    </svg>
  );
}

/* Copied with their artwork unchanged, so they draw as in igni's app. */

/** Two stacked sheets: "copy to clipboard". */
export function CopyIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="4" width="8.5" height="9.5" rx="1.5" />
      <path d="M3 11.5V3a1 1 0 0 1 1-1h7.5" />
    </svg>
  );
}

/** The tick a copy button shows once the text is on the clipboard. */
export function CopiedCheckIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

/** Artwork the json-render catalog's ``Icon`` (and the icon slots on
 *  ``Button``) can name. The visualizer agent picks the name, so an
 *  unknown one falls back to ``info``. The ``triangle*`` and ``dot``
 *  glyphs mark a ``Metric`` delta's direction. */
export const NAMED_ICON_PATHS: Record<string, string> = {
  check: "M4 8l3 3 5-6",
  x: "M4 4l8 8M12 4l-8 8",
  info: "M8 5v3M8 11h.01M2 8a6 6 0 1 0 12 0 6 6 0 0 0-12 0",
  warning: "M8 3l6 10H2L8 3zM8 7v3M8 11h.01",
  chevron: "M4 6l4 4 4-4",
  chevronUp: "M4 10l4-4 4 4",
  chevronRight: "M6 4l4 4-4 4",
  star: "M8 2l1.8 3.7 4 .6-2.9 2.9.7 4L8 11.3l-3.6 1.9.7-4L2.2 6.3l4-.6z",
  plus: "M8 3v10M3 8h10",
  minus: "M3 8h10",
  arrowUp: "M8 3l4 4H10v6H6V7H4z",
  arrowDown: "M8 13l-4-4h2V3h4v6h2z",
  triangleUp: "M8 4l5 8H3z",
  triangleDown: "M8 12L3 4h10z",
  dot: "M6.5 8a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0",
};

export function NamedIcon({ name, size = 14 }: IconProps & { name: string }) {
  return (
    <Svg size={size}>
      <path d={NAMED_ICON_PATHS[name] ?? NAMED_ICON_PATHS.info} />
    </Svg>
  );
}

/** A notification category's mark, all on the 16px grid at the set's
 *  1.6 stroke so they read as one family in their badges. */
const CATEGORY_PATHS = {
  // A shield with a raised mark: something waits on you.
  approval: "M8 1.9l4.9 1.9v3.9c0 3-2.1 5.2-4.9 6.4-2.8-1.2-4.9-3.4-4.9-6.4V3.8zM8 5.3v3.1M8 10.7h.01",
  // A triangle with a mark: something went wrong.
  failed: "M8 2.6l5.7 9.9H2.3L8 2.6zM8 6.6v2.7M8 11h.01",
  // A ringed tick: something finished.
  done: "M5.4 8.2l1.8 1.8 3.4-3.7M2 8a6 6 0 1 0 12 0 6 6 0 0 0-12 0",
  // A clock: it ran on its own time.
  background: "M8 4.8V8l2.1 1.4M2 8a6 6 0 1 0 12 0 6 6 0 0 0-12 0",
  // A speech bubble: somebody said something.
  people: "M3 3h10c.6 0 1 .4 1 1v6c0 .6-.4 1-1 1H8l-3 2.4V11H3c-.6 0-1-.4-1-1V4c0-.6.4-1 1-1zM5.2 6.2h5.6M5.2 8.2h3.4",
  // An arrow rising out of a ring: a new version.
  update: "M8 10.8V5.2M5.6 7.4L8 5l2.4 2.4M2 8a6 6 0 1 0 12 0 6 6 0 0 0-12 0",
  // Two blocks, one added: an extension.
  extension: "M2.5 6.5h4v7h-4zM6.5 9.5h4v4h-4zM9.5 2.5h4v4h-4z",
  // An arrow coming round again: a request being retried.
  connection: "M13.2 8a5.2 5.2 0 1 1-1.6-3.75M13.2 2.6v3.1h-3.1",
  // A bell: igni telling you something.
  notice: "M4.2 10.8V7.3a3.8 3.8 0 0 1 7.6 0v3.5l1.2 1.4H3zM6.7 14h2.6",
} as const;

/** The marks `CategoryIcon` draws. */
export type CategoryKey = keyof typeof CATEGORY_PATHS;

export function CategoryIcon({ category, size = 16 }: IconProps & { category: CategoryKey }) {
  return (
    <Svg size={size}>
      <path d={CATEGORY_PATHS[category]} />
    </Svg>
  );
}

/** A bulleted list with a nested row — the file-tree toggle. */
export function ListTreeIcon({ size = 15 }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 4h7.5M8.5 8h5M8.5 12h5" />
        <path d="M3 3.5v3.2c0 .55.45 1 1 1h1.5M4 10v1.5c0 .55.45 1 1 1h1.5" />
        <circle cx="3" cy="3" r="0.6" fill="currentColor" stroke="none" />
      </g>
    </svg>
  );
}

/** A speech bubble: the site launcher's icon. */
export function ChatBubbleIcon({ size = 22 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 4.2c0-1 .8-1.7 1.7-1.7h7.6c1 0 1.7.8 1.7 1.7v5c0 1-.8 1.7-1.7 1.7H7.2L4.4 13.3v-2.4h-.2c-1 0-1.7-.8-1.7-1.7v-5z" />
    </Svg>
  );
}

/** A bar: minimise a panel. */
export function MinimiseIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3.5 8h9" />
    </Svg>
  );
}

/** Three lines: open the thread list. */
export function MenuIcon({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
    </Svg>
  );
}

/** Two arrows chasing each other: read again. */
export function RefreshIcon({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M13 3.5v3h-3" />
      <path d="M12.6 6.5A5 5 0 1 0 13 9.5" />
    </Svg>
  );
}

/** An arrow up into a tray: send a file. */
export function UploadIcon({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 10.5V2.5M5 5.5l3-3 3 3" />
      <path d="M2.5 10.5v2.5h11v-2.5" />
    </Svg>
  );
}

/** An arrow down into a tray: save a file. */
export function DownloadIcon({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 2.5v8M5 7.5l3 3 3-3" />
      <path d="M2.5 10.5v2.5h11v-2.5" />
    </Svg>
  );
}

/** A magnifier: find something. */
export function SearchIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="7" cy="7" r="4.4" />
      <path d="M10.3 10.3 14 14" />
    </Svg>
  );
}

/** Two sliders: how something is shown. */
export function SlidersIcon({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 5h5M11.5 5h2M2.5 11h2M8.5 11h5" />
      <circle cx="9.5" cy="5" r="1.9" />
      <circle cx="6.5" cy="11" r="1.9" />
    </Svg>
  );
}

/** A small up arrow: up one folder. */
export function LevelUpIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 12.5V4M4.5 7.5 8 4l3.5 3.5" />
    </Svg>
  );
}

/** Four corners: fit a picture to its panel. */
export function ExpandIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4 7V4h3M12 7V4H9M4 9v3h3M12 9v3H9" />
    </Svg>
  );
}

/** Arrows to two corners: fill the window. */
export function MaximiseIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M9.5 3H13v3.5M13 3 9 7M6.5 13H3V9.5M3 13l4-4" />
    </Svg>
  );
}

/** Arrows back from the corners: the size it had. */
export function RestoreIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M12.5 7H9V3.5M9 7l4-4M3.5 9H7v3.5M7 9l-4 4" />
    </Svg>
  );
}

/** A plus: one more. */
export function PlusIcon({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 3v10M3 8h10" />
    </Svg>
  );
}

/** Three dots: more choices. */
export function MoreIcon({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="3.5" cy="8" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="8" r="1.1" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** A tick: the choice in force. */
export function CheckIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3 8.5l3.2 3L13 4.5" />
    </Svg>
  );
}

/** A chevron pointing left: back. */
export function ChevronLeftIcon({ size = 16 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M10 3.5L5.5 8l4.5 4.5" />
    </Svg>
  );
}

/** The cat of Open Bot Avatar's gallery (MIT, github.com/DominikScholz/open-bot-avatar), as igni's mark draws it. */
const CAT_BODY =
  "M50 23C68 23 82 30 82 45C82 58 68 65 50 65C32 65 18 58 18 45C18 30 32 23 50 23ZM24 42C21 32 20 22 22 15C23 11 26 10 29 12C34 16 39 21 44 28L36 42ZM64 42L56 28C61 21 66 16 71 12C74 10 77 11 78 15C80 22 79 32 76 42ZM38 56L62 56C70 56 74 66 74 76C74 83 70 86 63 86L37 86C30 86 26 83 26 76C26 66 30 56 38 56ZM70 72C77 74 81 70 80 64C79 60 81 57 84 58C87 59 88.5 63 88 68C87 77 80 83 70 81Z";

/** igni's mark: the eyeless cat on an accent disc. */
export function IgniMark({ size = 32 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" style={{ display: "block", flexShrink: 0 }}>
      <circle cx="50" cy="50" r="50" fill="var(--accent, #ee6138)" />
      <path d={CAT_BODY} fill="#fff" fillRule="nonzero" transform="translate(50 51) scale(0.6) translate(-53 -48)" />
    </svg>
  );
}

/** A chevron pointing down: shut an open panel. */
export function ChevronDownIcon({ size = 22 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4 6.5l4 4 4-4" />
    </Svg>
  );
}

/** A small arrow: a suggestion to send. */
export function ArrowRightIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3.5 8h9M9 4.5L12.5 8 9 11.5" />
    </Svg>
  );
}

/** A prompt in a window: a terminal. */
export function TerminalIcon({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="1.8" />
      <path d="M4.6 6l2.1 2-2.1 2M8.4 10.2h2.8" />
    </Svg>
  );
}

/** Three joined steps: a workflow. */
export function WorkflowIcon({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="4" cy="3.8" r="1.7" />
      <circle cx="4" cy="12.2" r="1.7" />
      <circle cx="12" cy="8" r="1.7" />
      <path d="M4 5.5v5M5.7 3.8h1.6c1 0 1.7.5 2.1 1.3l.9 1.5M5.7 12.2h1.6c1 0 1.7-.5 2.1-1.3l.9-1.5" />
    </Svg>
  );
}

/** A clock face: a schedule. */
export function ScheduleIcon({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.7V8l2.3 1.5" />
    </Svg>
  );
}

/** A plain sheet: a file. */
export function FileIcon({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4.5 1.8h4.7l3.3 3.3v7.6c0 .8-.6 1.4-1.4 1.4H4.5c-.8 0-1.4-.6-1.4-1.4V3.2c0-.8.6-1.4 1.4-1.4z" />
      <path d="M9 2v3.3h3.3" />
    </Svg>
  );
}
