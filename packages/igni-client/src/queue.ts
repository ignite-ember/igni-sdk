// Waiting for room in Fleet: the gateway's `queued` frames, and what they say.
//
// When Fleet has no room for a VM (the organisation, the app or the VM profile
// is at its running limit, or no server has the memory) the gateway queues the
// wake instead of turning the client away. A client that offers the
// `igni.queue.v1` subprotocol beside `igni.v1` is told so while it waits: a
// `queued` frame as soon as it joins the queue, another on each change, and one
// every few seconds besides. Each run of frames ends with igni's `welcome`
// (placed) or a close: `1013 queue_timeout` once the organisation's longest
// wait has passed. The frames are the gateway's, never igni's: they are not
// routed to a session or to `IgniClient.events()`.

/** The subprotocol a client offers beside `igni.v1` to be told it is waiting. */
export const QUEUE_SUBPROTOCOL = "igni.queue.v1";
/** The `type` of the gateway's frame while a wake waits. */
export const QUEUED = "queued";
/** The reasons the gateway's version 1 sends; a newer word is kept as sent. */
export const QUEUE_REASONS = ["org_limit", "profile_limit", "app_limit", "memory"] as const;
/** The stable word a `1013` close leads with when the organisation's longest wait passed. */
export const QUEUE_TIMEOUT = "queue_timeout";

/**
 * Where a wake stands in Fleet's queue, as the gateway last said.
 *
 * `reason` is the first scope that blocks it (`org_limit`, `profile_limit`,
 * `app_limit`) or `memory` when no server has room; `blocked_by` every scope
 * that blocks it, broadest first. `position` is 1-based. `eta_s` is an estimate
 * in seconds, given only once the gateway has seen enough wakes admitted, else
 * `null`. `limit` and `running` are the blocking scope's figures (`null` for
 * `memory`), `priority` the wake's base priority (1 to 9), `max_wait_s` the
 * organisation's longest wait, `detail` a sentence for a person (`memory` only).
 * `GET /v1/me` and the `503 busy` body carry fewer fields: what they leave out
 * is empty, and the 503 body has no `since`. Fields a newer gateway adds are kept.
 */
export interface QueueState {
  reason: string;
  blocked_by: string[];
  position: number;
  limit: number | null;
  running: number | null;
  priority: number | null;
  /** When the wake first joined the queue (RFC 3339); `null` only in a `503 busy` body. */
  since: string | null;
  eta_s: number | null;
  max_wait_s: number | null;
  detail: string | null;
  [field: string]: unknown;
}

/** `state.reason` when it is one of `QUEUE_REASONS`, else `other`: what to show for a newer word. */
export function knownReason(state: QueueState): string {
  return (QUEUE_REASONS as readonly string[]).includes(state.reason) ? state.reason : "other";
}

function intOrNull(value: unknown): number | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

function textOrNull(value: unknown): string | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }
  return typeof value === "string" ? value : undefined;
}

/**
 * The state a `queued` frame (or a `{"queued": …}` line's object, `/v1/me`'s
 * `vm.queue`, a busy body's `queue`) says, or `null` when it says none: no
 * `reason`, no `position`, or a field of the wrong kind.
 */
export function parseQueueState(raw: unknown): QueueState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const { type: _type, v: _v, ...fields } = raw as Record<string, unknown>;
  void _type;
  void _v;
  const position = fields.position;
  const blockedBy = fields.blocked_by ?? [];
  if (typeof fields.reason !== "string" || typeof position !== "number" || !Number.isInteger(position)) {
    return null;
  }
  if (!Array.isArray(blockedBy) || !blockedBy.every((scope) => typeof scope === "string")) {
    return null;
  }
  const numbers = {
    limit: intOrNull(fields.limit),
    running: intOrNull(fields.running),
    priority: intOrNull(fields.priority),
    eta_s: intOrNull(fields.eta_s),
    max_wait_s: intOrNull(fields.max_wait_s),
  };
  const texts = { since: textOrNull(fields.since), detail: textOrNull(fields.detail) };
  if ([...Object.values(numbers), ...Object.values(texts)].some((value) => value === undefined)) {
    return null;
  }
  if (typeof texts.since === "string" && Number.isNaN(Date.parse(texts.since))) {
    return null;
  }
  return {
    ...fields,
    reason: fields.reason,
    blocked_by: [...(blockedBy as string[])],
    position,
    limit: numbers.limit!,
    running: numbers.running!,
    priority: numbers.priority!,
    since: texts.since!,
    eta_s: numbers.eta_s!,
    max_wait_s: numbers.max_wait_s!,
    detail: texts.detail!,
  };
}

/** Where a `503 busy` body (its text) says the wake stood, or `null` for any other body. */
export function busyQueue(body: string): QueueState | null {
  try {
    const parsed = JSON.parse(body) as { error?: unknown; queue?: unknown } | null;
    if (!parsed || typeof parsed !== "object" || parsed.error !== "busy") {
      return null;
    }
    return parseQueueState(parsed.queue);
  } catch {
    return null;
  }
}

/** `Retry-After`'s seconds, or `null` when it is absent or not a number of seconds. */
export function retryAfter(value: string | null | undefined): number | null {
  const text = (value ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(text)) {
    return null;
  }
  const seconds = Number(text);
  return Number.isFinite(seconds) ? seconds : null;
}
