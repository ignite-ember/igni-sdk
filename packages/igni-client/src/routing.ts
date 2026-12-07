// Where each message from igni goes: the call waiting for it, a run's stream,
// every listener.
//
// igni sends every message to every client attached to it, so nothing here
// assumes a message is for us: a reply is matched by the `id` of the request it
// answers, and everything goes to whoever listens.

import { AsyncQueue, Deferred } from "./asyncQueue.js";
import type { IgniClientError } from "./errors.js";
import type { WireMessage } from "./wire.js";

/** Put on a stream's queue when its run can no longer be followed. */
export class Interruption {
  constructor(readonly error: IgniClientError) {}
}

/**
 * Put on a stream's queue when the socket dropped and is being opened again. The
 * run goes on in igni; what igni sends while the socket is down is lost. A
 * `Resumption` follows once it is open again and its sessions are attached, or an
 * `Interruption` when it will not open again.
 */
export class Suspension {}

/** Put on a stream's queue once the socket is open again and its sessions are attached. */
export class Resumption {}

/** What a followed call's queue holds: igni's messages, and what ends them. */
export type FollowItem = WireMessage | Interruption;

/** What a stream's queue holds: igni's messages, and what happened to the socket under them. */
export type StreamItem = FollowItem | Suspension | Resumption;

/** The requests in flight, the streams open and the listeners, by request id. */
export class Router {
  /** How many of the latest requests' ids `asked` remembers. */
  static readonly ASKED_KEPT = 1024;

  private readonly tag = randomTag();
  private ids = 0;
  private readonly waiting = new Map<string, Deferred<WireMessage>>();
  private readonly replies = new Map<string, string>();
  private readonly streams = new Map<string, AsyncQueue<StreamItem>>();
  // The session each stream is about, where its opener said: a paused run an
  // attach shows again while resuming goes to its run's stream.
  private readonly streamSessions = new Map<string, string>();
  // Between a drop and the attach that follows the socket opening again.
  private resuming = false;
  private readonly listeners = new Set<AsyncQueue<WireMessage>>();
  private readonly followers = new Set<AsyncQueue<FollowItem>>();
  private readonly askedIds: string[] = [];
  private readonly askedSet = new Set<string>();

  /** A request id no other client of the same igni sends: `rpc-1f2e3d4c-1`. */
  newId(prefix: string): string {
    this.ids += 1;
    return `${prefix}-${this.tag}-${this.ids}`;
  }

  // ── Calls ──

  expect(requestId: string, reply = "rpc_response"): Deferred<WireMessage> {
    const deferred = new Deferred<WireMessage>();
    this.waiting.set(requestId, deferred);
    this.replies.set(requestId, reply);
    this.remember(requestId);
    return deferred;
  }

  asked(requestId: string): boolean {
    return this.askedSet.has(requestId);
  }

  forget(requestId: string): void {
    this.waiting.delete(requestId);
    this.replies.delete(requestId);
  }

  private remember(requestId: string): void {
    if (!this.askedSet.has(requestId)) {
      this.askedSet.add(requestId);
      this.askedIds.push(requestId);
      while (this.askedIds.length > Router.ASKED_KEPT) {
        const dropped = this.askedIds.shift();
        if (dropped !== undefined) {
          this.askedSet.delete(dropped);
        }
      }
    }
  }

  // ── Streams and listeners ──

  /**
   * Collect every message answering `requestId`; pass `queue` to collect several
   * requests' in one place (a run and its answers). `sessionId` lets a paused run
   * an attach shows again after a drop reach this stream (`suspend`).
   */
  openStream(
    requestId: string,
    queue?: AsyncQueue<StreamItem>,
    sessionId = "",
  ): AsyncQueue<StreamItem> {
    const stream = queue ?? new AsyncQueue<StreamItem>();
    this.streams.set(requestId, stream);
    if (sessionId) {
      this.streamSessions.set(requestId, sessionId);
    }
    return stream;
  }

  closeStream(requestId: string): void {
    this.streams.delete(requestId);
    this.streamSessions.delete(requestId);
  }

  listen(): AsyncQueue<WireMessage> {
    const queue = new AsyncQueue<WireMessage>();
    this.listeners.add(queue);
    return queue;
  }

  unlisten(queue: AsyncQueue<WireMessage>): void {
    this.listeners.delete(queue);
  }

  follow(): AsyncQueue<FollowItem> {
    const queue = new AsyncQueue<FollowItem>();
    this.followers.add(queue);
    return queue;
  }

  unfollow(queue: AsyncQueue<FollowItem>): void {
    this.followers.delete(queue);
  }

  // ── Delivering ──

  deliver(event: WireMessage): void {
    for (const queue of this.listeners) {
      queue.put(event);
    }
    for (const follower of this.followers) {
      follower.put(event);
    }
    const id = event.id;
    if (!id) {
      return;
    }
    const waiter = this.waiting.get(id);
    if (waiter && event.type !== "rpc_request" && this.isAnswer(id, event)) {
      waiter.resolve(event);
      return;
    }
    const stream = this.streams.get(id);
    if (stream) {
      stream.put(event);
      return;
    }
    if (this.resuming && event.type === "run_paused" && this.asked(id)) {
      this.reshown(event);
    }
  }

  /** A paused run this client's attach showed again while resuming: to the runs of its session. */
  private reshown(event: WireMessage): void {
    const session = event.session_id;
    if (!session) {
      return;
    }
    const queues = new Set<AsyncQueue<StreamItem>>();
    for (const [requestId, queue] of this.streams) {
      if (this.streamSessions.get(requestId) === session) {
        queues.add(queue);
      }
    }
    for (const queue of queues) {
      queue.put(event);
    }
  }

  private isAnswer(requestId: string, event: WireMessage): boolean {
    if ((this.replies.get(requestId) ?? "rpc_response") === "rpc_response") {
      return event.type === "rpc_response" || event.type === "error";
    }
    return event.type !== "rpc_response";
  }

  /** End every call and run in flight: they cannot be followed any more. */
  interrupt(error: IgniClientError): void {
    this.resuming = false;
    for (const waiter of this.waiting.values()) {
      waiter.reject(error);
    }
    const item = new Interruption(error);
    for (const stream of this.streams.values()) {
      stream.put(item);
    }
    for (const follower of this.followers) {
      follower.put(item);
    }
  }

  /**
   * The socket dropped and is being opened again: calls in flight end with
   * `error`, runs wait. A call's answer may be lost with the socket, so it ends; so
   * does a followed call. A run goes on in igni and its stream stays open: it is
   * told the socket dropped (`Suspension`) and, after `resume`, that it is open
   * again (`Resumption`).
   */
  suspend(error: IgniClientError): void {
    this.resuming = true;
    for (const waiter of this.waiting.values()) {
      waiter.reject(error);
    }
    for (const follower of this.followers) {
      follower.put(new Interruption(error));
    }
    for (const queue of new Set(this.streams.values())) {
      queue.put(new Suspension());
    }
  }

  /** The socket is open again and its sessions are attached: the runs waiting go on. */
  resume(): void {
    this.resuming = false;
    for (const queue of new Set(this.streams.values())) {
      queue.put(new Resumption());
    }
  }
}

function randomTag(): string {
  return Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, "0");
}
