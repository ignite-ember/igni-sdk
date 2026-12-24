"use client";
/** Small pieces the screens share: a status pill, durations and times, and an error line. */

import { useEffect, useRef, type ReactNode } from "react";

import { RefreshIcon } from "../Icons.js";
import { Button } from "../page/Button.js";

/** How a status reads at a glance: working, good, a warning, bad, or quiet. */
export type Tone = "running" | "good" | "warn" | "bad" | "muted";

const TONES: Readonly<Record<string, Tone>> = {
  running: "running",
  cancelling: "warn",
  pending: "muted",
  waiting: "warn",
  completed: "good",
  succeeded: "good",
  failed: "bad",
  timeout: "bad",
  gave_up: "bad",
  cancelled: "muted",
  interrupted: "warn",
};

/** The tone of a status word; an unknown one is quiet. */
export function toneOf(status: string): Tone {
  return TONES[status] ?? "muted";
}

/** A status word in a pill tinted by its tone. */
export function StatusPill({ status }: { status: string }) {
  return (
    <span className="igni-screen-pill" data-tone={toneOf(status)}>
      {status.replace(/_/g, " ")}
    </span>
  );
}

/** A duration as people read it: `850ms`, `4.2s`, `3m12s`; `—` for none. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m${Math.round(s - m * 60)}s`;
}

/** A moment (epoch ms or an ISO string) as a short local date and time; `—` for none. */
export function formatWhen(when: number | string | null | undefined): string {
  if (when === null || when === undefined || when === "") return "—";
  const date = new Date(when);
  if (Number.isNaN(date.getTime())) return String(when);
  return date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** How often a task repeats, as people say it: `every 1 days` reads `every day`; a cron line stays as it is. */
export function formatRepeat(recurrence: string): string {
  const [, count, unit] = /^every (\d+) (minute|hour|day|week)s?$/.exec(recurrence) ?? [];
  if (!unit) return recurrence;
  if (unit === "day" && count === "7") return "every week";
  return count === "1" ? `every ${unit}` : `every ${count} ${unit}s`;
}

/** The message of whatever was thrown. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A failure line, read out as it appears. */
export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p className="igni-screen-error" role="alert">
      {children}
    </p>
  );
}

/** A quiet line for an empty or loading state. */
export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="igni-screen-empty">{children}</p>;
}

/** What a whole screen or pane says when it has nothing to show: an icon, a title, and what follows from it. */
export function ScreenState({ icon, title, children }: { icon?: ReactNode; title?: string; children?: ReactNode }) {
  return (
    <div className="igni-screen-state">
      {icon}
      {title && <p className="igni-screen-state-title">{title}</p>}
      {typeof children === "string" ? <p>{children}</p> : children}
    </div>
  );
}

/** Read the screen again: an icon button, named and titled "Refresh" unless told otherwise. */
export function RefreshButton({ onClick, label = "Refresh" }: { onClick: () => void; label?: string }) {
  return <Button variant="icon" label={label} className="igni-screen-icon-button" icon={<RefreshIcon />} onClick={onClick} />;
}

/** A list still loading: shimmering placeholder rows, read out as `label`. */
export function Skeleton({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div className="igni-skeleton" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} className="igni-skeleton-row" aria-hidden="true" />
      ))}
    </div>
  );
}

/** Content that opens and closes with its height; shut, it is out of the Tab order and hidden from screen readers. */
export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  // Set on the element itself: React 18 does not pass a boolean `inert`.
  useEffect(() => {
    box.current?.toggleAttribute("inert", !open);
  }, [open]);
  return (
    <div ref={box} className="igni-collapse" data-open={open || undefined} aria-hidden={!open || undefined}>
      <div className="igni-collapse-inner">{children}</div>
    </div>
  );
}
