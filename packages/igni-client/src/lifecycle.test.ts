// The socket a call waits for: while one is being opened again, and when none will open.

import { describe, expect, it } from "vitest";

import { sleep } from "./asyncQueue.js";
import { QueueTimedOut, Unavailable } from "./errors.js";
import { Lifecycle, Link } from "./lifecycle.js";
import type { Socket } from "./socket.js";

const link = (name: string) => new Link({ name } as unknown as Socket);

/** What `pending` came to within `ms`: its value, its error, or "waiting". */
type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown } | "waiting";

async function outcome<T>(pending: Promise<T>, ms = 100): Promise<Outcome<T>> {
  return Promise.race([
    pending.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    ),
    new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), ms)),
  ]);
}

/** The error `pending` was refused with within `ms`; fails when it was not refused by then. */
async function refused(pending: Promise<unknown>, ms = 100): Promise<unknown> {
  const result = await outcome(pending, ms);
  if (result === "waiting") {
    throw new Error(`expected a refusal within ${ms}ms, got no answer`);
  }
  if (result.ok) {
    throw new Error(`expected a refusal within ${ms}ms, got a value`);
  }
  return result.error;
}

describe("the socket a call waits for", () => {
  it("is an open one, given at once", async () => {
    const lifecycle = new Lifecycle();
    const open = link("open");
    lifecycle.opening(open);
    lifecycle.opened();
    expect(await outcome(lifecycle.socket(5, "igni"))).toEqual({ ok: true, value: open.socket });
  });

  it("is given to a caller that waited while it opened", async () => {
    const lifecycle = new Lifecycle();
    const pending = lifecycle.socket(5, "igni");
    const open = link("open");
    lifecycle.opening(open);
    lifecycle.opened();
    expect(await outcome(pending)).toEqual({ ok: true, value: open.socket });
  });

  it("is given to a caller that waited through a drop", async () => {
    const lifecycle = new Lifecycle();
    const dropped = link("dropped");
    lifecycle.opening(dropped);
    lifecycle.opened();
    lifecycle.lost(dropped);
    const pending = lifecycle.socket(5, "igni");
    const open = link("open");
    lifecycle.opening(open);
    lifecycle.opened();
    expect(await outcome(pending)).toEqual({ ok: true, value: open.socket });
  });

  it("is given to a caller whose socket was lost before welcome when the next one opens", async () => {
    const lifecycle = new Lifecycle();
    const pending = lifecycle.socket(5, "igni");
    const lost = link("lost");
    lifecycle.opening(lost);
    lifecycle.lost(lost);
    const open = link("open");
    lifecycle.opening(open);
    lifecycle.opened();
    expect(await outcome(pending)).toEqual({ ok: true, value: open.socket });
  });

  it("is given to a caller woken by an open that was lost before it ran, once the next one opens", async () => {
    const lifecycle = new Lifecycle();
    const pending = lifecycle.socket(5, "igni");
    const first = link("first");
    lifecycle.opening(first);
    lifecycle.opened();
    lifecycle.lost(first);
    await sleep(0); // the caller runs, finds it lost, and waits again
    const next = link("next");
    lifecycle.opening(next);
    lifecycle.opened();
    expect(await outcome(pending)).toEqual({ ok: true, value: next.socket });
  });

  it("is refused at once, with why, when the connection fails for good under a caller", async () => {
    const lifecycle = new Lifecycle();
    const pending = lifecycle.socket(5, "igni");
    const lost = link("lost");
    lifecycle.opening(lost);
    lifecycle.lost(lost);
    const error = new QueueTimedOut("no room");
    lifecycle.failed(error);
    expect(await refused(pending)).toBe(error);
  });

  it("is refused at once to a caller that was waiting when the client closed the connection", async () => {
    const lifecycle = new Lifecycle();
    const pending = lifecycle.socket(5, "igni");
    lifecycle.close();
    const error = await refused(pending);
    expect(error).toBeInstanceOf(Unavailable);
    expect((error as Unavailable).message).toMatch(/is not connected/);
  });

  it("is refused at once, as closed by the client, to a caller that comes after the client closed it", async () => {
    const lifecycle = new Lifecycle();
    lifecycle.close();
    const error = await refused(lifecycle.socket(5, "igni"));
    expect(error).toBeInstanceOf(Unavailable);
    expect((error as Unavailable).message).toMatch(/was closed by the client/);
  });

  it("is refused at once, with why, to a caller that comes after the connection failed", async () => {
    const lifecycle = new Lifecycle();
    const error = new QueueTimedOut("no room");
    lifecycle.failed(error);
    expect(await refused(lifecycle.socket(5, "igni"))).toBe(error);
  });

  it("is refused to a caller that waits longer than it may", async () => {
    const lifecycle = new Lifecycle();
    const error = await refused(lifecycle.socket(0.05, "igni"), 1000);
    expect(error).toBeInstanceOf(Unavailable);
    expect((error as Unavailable).message).toMatch(/is not connected/);
  });
});
