// `IgniClient`: one connection to one igni, and everything done through it.

import { IgniApi } from "./api.generated.js";
import { Backoff } from "./backoff.js";
import { Caller } from "./calls.js";
import { Commands } from "./commands.js";
import type { Me } from "./commands.js";
import { Connection } from "./connection.js";
import type { Event } from "./events.js";
import type { VmCredentialState } from "./models.generated.js";
import type { QueueState } from "./queue.js";
import { Router } from "./routing.js";
import { Sessions } from "./sessions.js";
import { signIn, type SignedIn } from "./signIn.js";
import { Fleet, requireFleet, type Target } from "./targets.js";

/** A connection to one igni — a producer's in Fleet, or one on this machine. */
export class IgniClient extends IgniApi {
  /** igni's sessions: create, open, list — and `attach`, igni's own call. */
  readonly sessions: Sessions;
  readonly target: Target;
  private readonly conn: Connection;
  private commandsValue: Commands | null = null;

  /**
   * `backoff` paces opening the socket again after Fleet said busy or it dropped.
   *
   * While Fleet has no room for the VM it holds the connection and says where it
   * stands (queue.ts): `onQueued` is called with each new `QueueState`, and
   * `queueState` is the latest. `queue: false` does not offer `igni.queue.v1`,
   * and the gateway then turns the client away busy after its usual wait.
   */
  constructor(
    target: Target,
    opts: { backoff?: Backoff; onQueued?: (state: QueueState) => void; queue?: boolean } = {},
  ) {
    const conn = new Connection(target, opts.backoff ?? new Backoff(), new Router(), opts.queue ?? true);
    super(new Caller(conn));
    this.target = target;
    this.conn = conn;
    this.sessions = new Sessions(conn);
    this.conn.onResync(() => this.sessions.reattach());
    if (opts.onQueued) {
      this.conn.onQueued(opts.onQueued);
    }
  }

  /** Where the VM's wake stands in Fleet's queue while it waits for room; `null` once igni said welcome. */
  get queueState(): QueueState | null {
    return this.conn.queueState;
  }

  /** Call `callback` with each new `QueueState` while Fleet holds the connection for room. */
  onQueued(callback: (state: QueueState) => void): void {
    this.conn.onQueued(callback);
  }

  /** Open the connection. */
  async connect(): Promise<this> {
    await this.conn.open();
    return this;
  }

  async close(): Promise<void> {
    await this.conn.close();
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  /** igni's name for this connection; its own messages carry it. */
  get clientId(): string {
    return this.conn.clientId;
  }

  /** Shell commands in the VM, through Fleet's gateway. Not available for a local igni. */
  get commands(): Commands {
    if (this.commandsValue === null) {
      this.commandsValue = new Commands(requireFleet(this.target, "commands"));
    }
    return this.commandsValue;
  }

  /** What igni on a Fleet VM last said of its own credential, or `null` before it said anything. */
  get vmCredential(): VmCredentialState | null {
    return this.conn.vmCredential;
  }

  /** Who the gateway says this client is — producer, organisation, group — and its VM's state. */
  async me(): Promise<Me> {
    requireFleet(this.target, "me");
    return this.commands.me();
  }

  /** Sign the person in to the igni in their Fleet VM again: the gateway's POST /v1/sign-in. */
  async signIn(): Promise<SignedIn> {
    return signIn(requireFleet(this.target, "sign_in"));
  }

  /** Every message igni sends from now on, from every session and every client attached. */
  async *events(): AsyncGenerator<Event> {
    const queue = this.conn.router.listen();
    try {
      for (;;) {
        yield (await queue.get()) as unknown as Event;
      }
    } finally {
      this.conn.router.unlisten(queue);
    }
  }
}

export { Fleet };
