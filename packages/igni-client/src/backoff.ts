// How long to wait between attempts to open igni's socket.

/** A source of uniform numbers in [0, 1): `Math.random`, or a seeded generator's. */
export type Uniform = () => number;

/**
 * `attempts` waits, starting at `first` seconds and doubling up to `most`, each
 * spread by `jitter`.
 *
 * Attempt `i` (from 0) waits `min(most, first * 2**i)`, multiplied by a random
 * factor between `1 - jitter` and `1 + jitter`, so clients turned away together
 * do not come back together. When the gateway said how long to wait
 * (`Retry-After`, on an `Unavailable` as `retryAfter`), the wait is at least
 * that, multiplied by a factor between 1 and `1 + jitter`.
 */
export class Backoff {
  readonly attempts: number;
  readonly first: number;
  readonly most: number;
  readonly jitter: number;

  constructor(opts: { attempts?: number; first?: number; most?: number; jitter?: number } = {}) {
    this.attempts = opts.attempts ?? 5;
    this.first = opts.first ?? 0.5;
    this.most = opts.most ?? 8.0;
    this.jitter = opts.jitter ?? 0.2;
    if (!(this.jitter >= 0 && this.jitter <= 1)) {
      throw new RangeError("jitter is 0 to 1");
    }
  }

  /** The wait before attempt `attempt` (from 0), in seconds; at least `retryAfter` when it is given. */
  delay(attempt: number, retryAfter: number | null = null, uniform: Uniform = Math.random): number {
    const base = Math.min(this.most, this.first * 2.0 ** Math.min(attempt, 64));
    const wait = base * (1 - this.jitter + 2 * this.jitter * uniform());
    if (retryAfter === null) {
      return wait;
    }
    return Math.max(wait, retryAfter) * (1 + this.jitter * uniform());
  }

  /** The `attempts` waits, in seconds, with no `Retry-After`. */
  *delays(uniform: Uniform = Math.random): IterableIterator<number> {
    for (let i = 0; i < this.attempts; i++) {
      yield this.delay(i, null, uniform);
    }
  }
}
