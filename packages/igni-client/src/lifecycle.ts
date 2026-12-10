// Where the connection to igni is: opening, open, down, failed for good, or closed.

import { Deferred, sleep } from "./asyncQueue.js";
import { Unavailable } from "./errors.js";
import type { IgniClientError } from "./errors.js";
import type { Welcome } from "./models.generated.js";
import type { QueueState } from "./queue.js";
import type { Socket } from "./socket.js";

export enum Phase {
  Down = "down",
  Opening = "opening",
  Open = "open",
  Failed = "failed",
  Closed = "closed",
}

/** One socket opened to igni, and the `welcome` it waits for. */
export class Link {
  readonly welcomed = new Deferred<Welcome>();
  /** When the gateway last said anything before `welcome` (a `queued` frame), in ms. */
  heardAt = performance.now();
  /** Where the wake last stood in Fleet's queue on this socket, or `null` before any `queued` frame. */
  queue: QueueState | null = null;
  constructor(readonly socket: Socket) {}
}

/** The connection's phase, the latest socket, and — once it failed — why. */
export class Lifecycle {
  phase = Phase.Down;
  link: Link | null = null;
  failure: IgniClientError | null = null;
  /** Settled by every change of phase, then replaced: whoever waits looks at the phase again. */
  private changed = new Deferred<void>();

  opening(link: Link): void {
    this.phase = Phase.Opening;
    this.link = link;
    this.moved();
  }

  opened(): void {
    this.phase = Phase.Open;
    this.failure = null;
    this.moved();
  }

  /** `link` closed. True when it was the live one. */
  lost(link: Link): boolean {
    if (this.link !== link || (this.phase !== Phase.Opening && this.phase !== Phase.Open)) {
      return false;
    }
    this.phase = Phase.Down;
    this.moved();
    return true;
  }

  /** Whether `link` is the socket in use: the latest one, open. */
  live(link: Link): boolean {
    return this.link === link && this.phase === Phase.Open;
  }

  failed(error: IgniClientError): void {
    this.phase = Phase.Failed;
    this.failure = error;
    this.moved();
  }

  close(): Link | null {
    this.phase = Phase.Closed;
    this.moved();
    return this.link;
  }

  /** The phase changed: wake whoever waits for a socket, so that it looks again. */
  private moved(): void {
    this.changed.resolve();
    this.changed = new Deferred<void>();
  }

  /** The latest link's `welcome`, while it has not arrived. */
  pendingWelcome(): Deferred<Welcome> | null {
    if (this.link === null || this.link.welcomed.done) {
      return null;
    }
    return this.link.welcomed;
  }

  /**
   * The open socket, waiting up to `timeout` seconds while it is being opened again. It is
   * given as soon as one is open, and refused as soon as the connection fails for good.
   */
  async socket(timeout: number, where: string): Promise<Socket> {
    const deadline = performance.now() + timeout * 1000;
    let waited = false;
    for (;;) {
      if (this.failure !== null && this.phase !== Phase.Open) {
        throw this.failure;
      }
      if (this.phase === Phase.Open && this.link !== null) {
        return this.link.socket;
      }
      if (this.phase === Phase.Closed) {
        // A caller that comes after the client closed it hears that; one that was waiting hears it is not connected.
        throw new Unavailable(waited ? `${where} is not connected` : `${where} was closed by the client`);
      }
      waited = true;
      const remaining = (deadline - performance.now()) / 1000;
      if (remaining <= 0) {
        throw this.failure ?? new Unavailable(`${where} is not connected`);
      }
      const timedOut = Symbol("timeout");
      const changed = this.changed;
      const result = await Promise.race([
        changed.promise.then(() => undefined),
        sleep(remaining).then(() => timedOut),
      ]);
      if (result === timedOut) {
        throw this.failure ?? new Unavailable(`${where} is not connected`);
      }
    }
  }
}
