"use client";
/** Small pieces the screens share: a status pill, durations and times, and an error line. */

import type { ReactNode } from "react";

import { ChevronIcon } from "../Icons.js";
import { Button } from "../page/Button.js";

/** How a status reads at a glance: working, good, a warning, bad, or quiet. */
export type Tone = "running" | "good" | "warn" | "bad" | "muted";

const TONES: Readonly<Record<string, Tone>> = {
  running: "running",
  cancelling: "warn",
  pending: "warn",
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

/** The compact layout's way back from a detail to its list: small, at the start, with a chevron. */
export function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      variant="secondary"
      size="sm"
      className="igni-screen-back"
      icon={
        <span className="igni-screen-back-icon" aria-hidden="true">
          <ChevronIcon size={12} />
        </span>
      }
      onClick={onClick}
    >
      Back
    </Button>
  );
}
