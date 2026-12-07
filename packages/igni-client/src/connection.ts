// One connection to igni's socket: requests out, messages routed back.
//
// igni sends every message to every client attached to it, so nothing here
// assumes a message is for us. Replies are matched by the `id` of the request
// they answer; everything else goes to whoever is listening.
//
// What can happen to the socket (Fleet only, unless noted):
//  * igni moved — a second `welcome` arrives on the same socket: runs and calls
//    in flight end with RunInterrupted and the client re-attaches its sessions.
//  * the token runs out — the gateway closes a socket when the token it was opened
//    with runs out (an app's lasts ten minutes). A gateway that says how long the
//    socket has (reauth.ts) is sent a fresh token on the open socket a minute
//    before (REAUTH_BEFORE), so the socket, and every run on it, goes on.
//  * no room yet — when Fleet has no room for the VM, a client that offered
//    `igni.queue.v1` is held on the socket and told where it stands with `queued`
//    frames (queue.ts) until igni's `welcome`; each frame gives the `welcome`
//    another WELCOME_TIMEOUT. A close `1013 queue_timeout` is final (QueueTimedOut).
//  * the socket closed — 1013 (busy) / 1011 / a dropped line are opened again
//    with a fresh token, backing off (with jitter, at least a Retry-After); 1008 is final (NotAllowed / GroupIsLocalOnly),
//    except `1008 token_expired`, which is opened again. Calls in flight end with
//    RunInterrupted; runs do not: once the socket is open again and the sessions
//    attached, each run is followed on if igni says it is still going (runs.ts).
//    A local igni that closed has stopped (Unavailable).

import { Backoff } from "./backoff.js";
import { sleep } from "./asyncQueue.js";
import {
  AuthError,
  GROUP_LOCAL_ONLY,
  GroupIsLocalOnly,
  IgniClientError,
  NotAllowed,
  QueueTimedOut,
  RpcError,
  RunInterrupted,
  TOKEN_EXPIRED,
  Unavailable,
  reasonToken,
} from "./errors.js";
import { parseEvent } from "./events.js";
import { Lifecycle, Link, Phase } from "./lifecycle.js";
import { NOT_FOR_CLIENTS } from "./api.generated.js";
import type { VmCredentialState, Welcome } from "./models.generated.js";
import { QUEUED, QUEUE_TIMEOUT, parseQueueState, type QueueState } from "./queue.js";
import { expiresIn } from "./reauth.js";
import { Router } from "./routing.js";
import type { Socket } from "./socket.js";
import { Fleet } from "./targets.js";
import type { Target } from "./targets.js";
import type { WireMessage } from "./wire.js";
import { toWire } from "./wire.js";

const UNBOUND = "igni is not bound to a producer yet; retry shortly";
const BUSY = 1013;
const NOT_A_PRODUCER = 1008;

export type Resync = () => Promise<void>;
/** Told each new `QueueState` while Fleet holds the connection for room. */
export type OnQueued = (state: QueueState) => void;

function sameState(a: QueueState | null, b: QueueState | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** igni's socket, kept open. `router` hands out what comes back. */
export class Connection {
  /** How long the first `welcome` may take, in seconds; each `queued` frame gives it this much again. */
  static WELCOME_TIMEOUT = 45.0;
  static readonly RPC_TIMEOUT = 60.0;
  static readonly UNBOUND_RETRY_SECONDS = 1.0;
  static readonly UNBOUND_RETRIES = 30;
  /** How long before the gateway would close the socket it is sent a fresh token, in seconds. */
  static REAUTH_BEFORE = 60.0;
  /** A re-authentication that did not move the close is tried again this much later, while there is time. */
  static REAUTH_RETRY = 10.0;

  clientId = "";
  vmCredential: VmCredentialState | null = null;
  /** Where the wake stands in Fleet's queue, or `null` when it is not waiting. */
  queueState: QueueState | null = null;
  readonly router: Router;
  private readonly lifecycle = new Lifecycle();
  private readonly resyncs: Resync[] = [];
  private readonly queuedCallbacks: OnQueued[] = [];

  constructor(
    readonly target: Target,
    private readonly backoff: Backoff,
    router: Router,
    /** Whether a Fleet connection offers `igni.queue.v1`, to be told while it waits for room. */
    readonly queue = true,
  ) {
    this.router = router;
  }

  // ── Lifecycle ──

  async open(): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.openOnce();
        return;
      } catch (error) {
        if (error instanceof AuthError || error instanceof NotAllowed || error instanceof QueueTimedOut) {
          throw error;
        }
        if (!(error instanceof Unavailable)) {
          throw error;
        }
        if (!this.target.reconnects || attempt >= this.backoff.attempts) {
          throw error;
        }
        await sleep(this.backoff.delay(attempt, error.retryAfter));
      }
    }
  }

  async close(): Promise<void> {
    const link = this.lifecycle.close();
    if (link) {
      await this.hangUp(link.socket);
    }
    this.failAll(new Unavailable("the client was closed"));
    await this.target.aclose();
  }

  onResync(callback: Resync): void {
    this.resyncs.push(callback);
  }

  /** Call `callback` with each new `QueueState` while Fleet holds the connection for room. */
  onQueued(callback: OnQueued): void {
    this.queuedCallbacks.push(callback);
  }

  private openTarget(): Promise<Socket> {
    if (this.target instanceof Fleet) {
      return this.target.open({ queue: this.queue });
    }
    return this.target.open();
  }

  /** igni's `welcome` on `link`, or `null` after WELCOME_TIMEOUT with no word from the gateway. */
  private async welcome(link: Link): Promise<Welcome | null> {
    const timedOut = Symbol("timeout");
    for (;;) {
      const remaining = link.heardAt / 1000 + Connection.WELCOME_TIMEOUT - performance.now() / 1000;
      if (remaining <= 0) {
        return null;
      }
      const race = await Promise.race([link.welcomed.promise, sleep(remaining).then(() => timedOut)]);
      if (race !== timedOut) {
        return race as Welcome;
      }
      // a `queued` frame may have moved `heardAt`; the loop decides
    }
  }

  private async openOnce(): Promise<void> {
    const link = new Link(await this.openTarget());
    this.lifecycle.opening(link);
    this.read(link);
    let welcome: Welcome;
    try {
      const welcomed = await this.welcome(link);
      if (welcomed === null) {
        await this.hangUp(link.socket);
        throw new Unavailable(`${this.target.describe()} did not say welcome`);
      }
      welcome = welcomed;
    } catch (error) {
      if (error instanceof IgniClientError) {
        await this.hangUp(link.socket);
      }
      throw error;
    }
    this.clientId = welcome.client_id ?? "";
    this.lifecycle.opened();
    const seconds = expiresIn(link.socket);
    if (seconds !== null && this.target instanceof Fleet) {
      void this.keepAuthenticated(link, this.target, seconds);
    }
  }

  // ── Keeping the socket's token current ──

  /**
   * Send the gateway a fresh token before it closes `link`, for as long as it is in
   * use. A token that does not move the close (the same one again, or refused) is
   * tried again REAUTH_RETRY later while there is time; a token source that refuses
   * (AuthError: the app's key revoked) is not. Either way the gateway then closes
   * the socket at the token's end and it is opened again as after any drop — or,
   * refused, not.
   */
  private async keepAuthenticated(link: Link, fleet: Fleet, seconds: number): Promise<void> {
    const now = () => performance.now() / 1000;
    let closesAt = now() + seconds;
    let attemptAt = closesAt - Connection.REAUTH_BEFORE;
    for (;;) {
      await sleep(Math.max(0, attemptAt - now()));
      if (!this.lifecycle.live(link)) {
        return;
      }
      let granted: number | null = null;
      try {
        granted = await this.reauthenticate(await fleet.auth.token());
      } catch (error) {
        if (error instanceof AuthError || !(error instanceof IgniClientError)) {
          return;
        }
      }
      const at = now();
      // The gateway counts whole seconds, so the same token again can seem a second
      // longer; a fresh one moves the close by the time since the last.
      if (granted !== null && at + granted > closesAt + Math.min(1, granted / 4)) {
        closesAt = at + granted;
        attemptAt = closesAt - Connection.REAUTH_BEFORE;
        continue;
      }
      attemptAt = at + Connection.REAUTH_RETRY;
      if (attemptAt >= closesAt) {
        return;
      }
    }
  }

  /** Hand the gateway `token` on the open socket: the seconds it now has, or `null` when refused. */
  private async reauthenticate(token: string): Promise<number | null> {
    const requestId = this.router.newId("reauth");
    const reply = await this.exchangeFrame(
      { type: "gateway_reauth", id: requestId, token },
      requestId,
      "re-authenticating the socket",
      Connection.RPC_TIMEOUT,
      "rpc_response",
    );
    if (reply.type !== "rpc_response" || reply.error) {
      return null;
    }
    const granted = (reply.result as { expires_in?: unknown } | null)?.expires_in;
    return typeof granted === "number" ? granted : null;
  }

  private async hangUp(socket: Socket): Promise<void> {
    try {
      await socket.close();
    } catch {
      // a socket that cannot be closed is already gone
    }
  }

  // ── Sending ──

  async send(frame: WireMessage): Promise<void> {
    const socket = await this.lifecycle.socket(Connection.WELCOME_TIMEOUT, this.target.describe());
    try {
      socket.send(toWire(frame));
    } catch (error) {
      throw new Unavailable(`${this.target.describe()} went away: ${String(error)}`);
    }
  }

  async ask(
    method: string,
    args: Record<string, unknown> = {},
    opts: {
      sessionId?: string;
      timeout?: number | null;
      requestId?: string;
      reply?: string;
    } = {},
  ): Promise<WireMessage> {
    if (NOT_FOR_CLIENTS.has(method)) {
      throw new Error(`${method} is not a client's to send`);
    }
    const wait = opts.timeout === undefined ? Connection.RPC_TIMEOUT : opts.timeout;
    const reply = opts.reply ?? "rpc_response";
    for (let i = 0; i < Connection.UNBOUND_RETRIES; i++) {
      const sentAs = opts.requestId || this.router.newId("rpc");
      const envelope = opts.sessionId ? { session_id: opts.sessionId } : {};
      const request: WireMessage = {
        type: "rpc_request",
        id: sentAs,
        method,
        args,
        ...envelope,
      };
      const answer = await this.exchangeFrame(request, sentAs, method, wait, reply);
      if (answer.type === "rpc_response" && answer.error) {
        if (answer.error === UNBOUND) {
          await sleep(Connection.UNBOUND_RETRY_SECONDS);
          continue;
        }
        throw RpcError.of(
          method,
          String(answer.error),
          typeof answer.code === "string" ? answer.code : null,
        );
      }
      return answer;
    }
    throw new Unavailable(
      `${this.target.describe()} was not bound to its producer in time`,
    );
  }

  /** Send `frame` and return the first message igni answers it with, by `requestId`. */
  async exchange(frame: WireMessage, requestId: string, what: string): Promise<WireMessage> {
    return this.exchangeFrame(frame, requestId, what, Connection.RPC_TIMEOUT, "message");
  }

  private async exchangeFrame(
    frame: WireMessage,
    requestId: string,
    what: string,
    timeout: number | null,
    reply: string,
  ): Promise<WireMessage> {
    const answer = this.router.expect(requestId, reply);
    try {
      await this.send(frame);
      if (timeout === null) {
        return await answer.promise;
      }
      const timedOut = Symbol("timeout");
      const race = await Promise.race([
        answer.promise,
        sleep(timeout).then(() => timedOut),
      ]);
      if (race === timedOut) {
        throw new Unavailable(`${what} got no answer from ${this.target.describe()}`);
      }
      return race as WireMessage;
    } finally {
      this.router.forget(requestId);
    }
  }

  // ── Reading ──

  private read(link: Link): void {
    const where = this.target.describe();
    link.socket.onMessage((raw) => {
      let decoded: unknown;
      try {
        decoded = JSON.parse(raw);
      } catch {
        return;
      }
      if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) {
        return;
      }
      if ((decoded as WireMessage).type === QUEUED) {
        this.queued(link, decoded as Record<string, unknown>);
        return;
      }
      this.route(parseEvent(decoded as WireMessage));
    });
    link.socket.onClose(() => {
      if (!this.lifecycle.lost(link)) {
        return;
      }
      this.setQueueState(null);
      if (!link.welcomed.done) {
        link.welcomed.reject(this.closeError(link));
      } else {
        void this.closed(link);
      }
    });
  }

  /** The gateway holds `link` for room: note where it stands, and give `welcome` more time. */
  private queued(link: Link, frame: Record<string, unknown>): void {
    link.heardAt = performance.now();
    const state = parseQueueState(frame);
    if (state === null) {
      return;
    }
    link.queue = state;
    if (this.lifecycle.link === link) {
      this.setQueueState(state);
    }
  }

  /** Keep `state`, telling each `onQueued` callback when it is a new one. */
  private setQueueState(state: QueueState | null): void {
    const changed = state !== null && !sameState(state, this.queueState);
    this.queueState = state;
    if (!changed) {
      return;
    }
    for (const callback of [...this.queuedCallbacks]) {
      try {
        callback(state);
      } catch {
        // a caller's callback failing must not stop the socket
      }
    }
  }

  private closeError(link: Link): IgniClientError {
    const socket = link.socket;
    const code = socket.closeCode;
    const reason = socket.closeReason || "";
    const where = this.target.describe();
    if (this.tokenExpired(socket)) {
      return new Unavailable(`${where} closed the connection as its token expired: ${reason}`);
    }
    if (code === NOT_A_PRODUCER && reasonToken(reason) === GROUP_LOCAL_ONLY) {
      return new GroupIsLocalOnly(
        `${where} closed the connection: the person's group runs igni only on their own ` +
          `computer (${reason}); use the local igni`,
      );
    }
    if (code === NOT_A_PRODUCER) {
      return new NotAllowed(`${where} closed the connection: ${reason || "not allowed"}`);
    }
    if (code === BUSY && reasonToken(reason) === QUEUE_TIMEOUT) {
      return new QueueTimedOut(`${where} found no room for the VM in time (${reason})`, link.queue);
    }
    if (code === BUSY) {
      return new Unavailable(`${where} is busy; retry (${reason || "busy"})`);
    }
    return new Unavailable(`${where} closed the connection (${code}): ${reason}`);
  }

  private route(event: WireMessage): void {
    if (event.type === "push_notification" && event.channel === "vm_credential") {
      this.vmCredential = (event.payload as VmCredentialState | undefined) ?? null;
    }
    if (event.type !== "welcome") {
      this.router.deliver(event);
      return;
    }
    this.setQueueState(null);
    const welcomed = this.lifecycle.pendingWelcome();
    if (welcomed !== null) {
      welcomed.resolve(event as unknown as Welcome);
      return;
    }
    // igni moved behind the gateway: a new igni, the same socket.
    this.clientId = (event as unknown as Welcome).client_id ?? "";
    this.router.interrupt(
      new RunInterrupted("igni moved while this was going; it may have finished"),
    );
    void this.runResync();
  }

  private async closed(link: Link): Promise<void> {
    const socket = link.socket;
    const code = socket.closeCode;
    const where = this.target.describe();
    const error = this.closeError(link);
    const final = code === NOT_A_PRODUCER && !this.tokenExpired(socket);
    if (final || error instanceof QueueTimedOut || !this.target.reconnects) {
      this.fail(error);
      return;
    }
    // Calls in flight end; runs go on in igni, and are followed on once it is open again.
    this.router.suspend(
      new RunInterrupted(`the connection to ${where} dropped (${code}); it may have finished`),
    );
    let waits: number | null = null;
    for (let attempt = 0; attempt < this.backoff.attempts; attempt++) {
      await sleep(this.backoff.delay(attempt, waits));
      try {
        await this.openOnce();
      } catch (error) {
        if (error instanceof AuthError || error instanceof NotAllowed || error instanceof QueueTimedOut) {
          this.fail(error);
          return;
        }
        waits = error instanceof Unavailable ? error.retryAfter : null;
        continue;
      }
      await this.runResync();
      this.router.resume();
      return;
    }
    this.fail(new Unavailable(`${where} could not be reached again after it closed (${code})`));
  }

  private tokenExpired(socket: Socket): boolean {
    return (
      socket.closeCode === NOT_A_PRODUCER &&
      reasonToken(socket.closeReason || "") === TOKEN_EXPIRED
    );
  }

  private async runResync(): Promise<void> {
    for (const callback of [...this.resyncs]) {
      try {
        await callback();
      } catch {
        // a re-attach that failed is logged on igni's side; the next run retries
      }
    }
  }

  private fail(error: IgniClientError): void {
    this.lifecycle.failed(error);
    this.failAll(error);
  }

  private failAll(error: IgniClientError): void {
    this.router.interrupt(error);
    const welcomed = this.lifecycle.pendingWelcome();
    welcomed?.reject(error);
  }

  get phase(): Phase {
    return this.lifecycle.phase;
  }
}
