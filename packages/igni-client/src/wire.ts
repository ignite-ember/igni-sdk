// The bytes on igni's socket: what a frame serialises to, and the loose shape
// of a message read back.

import type { JsonValue } from "./models.generated.js";

/** One message a client sends: a `type` and the fields given a value. */
export type Frame = { type: string } & Record<string, unknown>;

/**
 * A message read off the socket, before it is narrowed to a typed `Event`.
 *
 * Every field is optional: a message a newer igni sends may carry more, and one
 * this version reads may carry less. Readers fill in with `?? default`.
 */
export interface WireMessage {
  type: string;
  id?: string;
  session_id?: string;
  event_seq?: number;
  run_id?: string;
  parent_run_id?: string;
  channel?: string;
  payload?: unknown;
  client_id?: string;
  result?: JsonValue;
  error?: string | null;
  code?: string | null;
  text?: string;
  [key: string]: unknown;
}

/**
 * The messages igni continues a trace from: they carry `traceparent`, the
 * caller's current W3C trace context. No method takes it; the transport
 * fills it in (`TraceContext`). A test at the repository's root holds this
 * list to igni-core's contract.
 */
export const TRACED_MESSAGES: ReadonlySet<string> = new Set([
  "command",
  "hitl_response_batch",
  "rpc_request",
  "user_message",
]);

/**
 * Where the caller's current trace comes from. igni-client depends on no
 * OpenTelemetry package; a program that traces hands it one, once:
 *
 *     import { context, propagation } from "@opentelemetry/api";
 *     TraceContext.use(() => {
 *       const carrier: Record<string, string> = {};
 *       propagation.inject(context.active(), carrier);
 *       return carrier.traceparent ?? "";
 *     });
 */
export class TraceContext {
  private static provider: (() => string) | null = null;

  /** Read the current trace from `provider` from now on; `null` stops. */
  static use(provider: (() => string) | null): void {
    TraceContext.provider = provider;
  }

  /** The current `traceparent`, or `""` when there is none (or no provider). */
  static current(): string {
    try {
      return TraceContext.provider?.() ?? "";
    } catch {
      return "";
    }
  }
}

/**
 * `frame` as igni reads it: its `type` and every field given a value.
 *
 * A field left `undefined` is dropped, so igni applies the contract's default.
 * A message igni continues a trace from carries the current one when it was
 * given none (`TraceContext`).
 */
export function toWire(frame: Frame): string {
  const out: Record<string, unknown> = { type: frame.type };
  if (TRACED_MESSAGES.has(frame.type) && frame.traceparent === undefined) {
    const trace = TraceContext.current();
    if (trace) out.traceparent = trace;
  }
  for (const [key, value] of Object.entries(frame)) {
    if (key !== "type" && value !== undefined) {
      out[key] = value;
    }
  }
  return JSON.stringify(out);
}
