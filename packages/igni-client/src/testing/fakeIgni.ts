// A loopback backend that speaks igni's wire, for the client's own tests.
//
// It stands in for igni (a local socket), for Fleet's gateway (/v1/connect,
// /v1/me, /v1/commands) and for igni server's token endpoints, over one real
// http.Server with a real `ws` upgrade — so the client is exercised against the
// protocol on a real socket, not a mock. This module is test-only: it is not
// built into `dist` and not published.
//
// It speaks Fleet's queue too (queue.ts): `holdNext(frames)` holds the next
// connection that offers `igni.queue.v1` with those `queued` frames before igni's
// `welcome` (or a `1013 queue_timeout`, `ends: "timeout"`), and closes one that
// does not offer it `1013 busy, retry`, as the gateway does an old client.
// `answerBusy(path, body)` answers the next handshake or call on `path` `503`
// with `Retry-After`; `requeue(frames)` sends frames then a new `welcome` on
// every open socket; `offered` is every handshake's subprotocols.

import { createHash, createVerify } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { METHODS } from "../api.generated.js";
import { FakeWorkflows } from "./fakeWorkflows.js";

/** An app's registered public key: RSA (`n`, `e`; `kty` may be left out) or EC P-256. */
interface Jwk {
  kty?: "RSA" | "EC";
  kid: string;
  n?: string;
  e?: string;
  crv?: string;
  x?: string;
  y?: string;
}

/** What the fake does when a run starts: its events, and whether it pauses. */
export interface RunScript {
  /** Content chunks streamed before (and, after an approval, after) the pause. */
  chunks?: string[];
  /** When set, the run pauses for approval of these tool calls. */
  pause?: Array<{
    requirement_id: string;
    tool_name: string;
    friendly_name?: string;
    editable?: boolean;
    tool_args?: Record<string, unknown>;
  }>;
  /** Chunks streamed after the approval is answered. */
  afterApproval?: string[];
  /** When set, the run ends with this `run_error` instead of completing. */
  error?: string;
}

type Ev = Record<string, unknown>;
type Answer = unknown | ((args: Record<string, unknown>) => unknown | Promise<unknown>);

export interface FakeOptions {
  /** A local socket needs this token offered as `igni-token.<t>`; omit for a dev backend. */
  requireToken?: string;
  /** Fleet's /v1/connect requires this bearer; omit to accept any. */
  requireBearer?: string;
  /** rpc_request answers, by method name. A value is `result`; a function gets the args. */
  answers?: Record<string, Answer>;
  /** The run the fake plays for a user_message. */
  run?: RunScript;
  /** A full event list to stream for a user_message (fills session_id/id/run_id). */
  runScript?: (text: string) => Ev[];
  /** The gateway's /v1/me body. */
  me?: Record<string, unknown>;
  /** The app public JWK the fake verifies a client assertion against. */
  appJwk?: Jwk;
  /** The issuer the fake advertises and checks a client assertion's `aud` against. */
  issuer?: string;
  /** Pushes to emit right after answering a given rpc method, for following a Call. */
  streamPushes?: Record<string, Array<{ channel: string; payload: Record<string, unknown> }>>;
  /** A status to answer /v1/me with instead of 200 (for testing the refusal mapping). */
  meStatus?: number;
  /** The /v1/me/cloud 200 body (cloud discovery). */
  cloud?: Record<string, unknown>;
  /**
   * The person's further spaces: igni server lists them after the default one, and
   * the gateway opens each with `space=<id>`. `null` plays an igni server older than
   * spaces, which lists none.
   */
  spaces?: Array<{ id: string; name?: string; profile?: string }> | null;
  /** A status to answer /v1/me/cloud with instead of 200. */
  cloudStatus?: number;
  /** Omit `igni_gateway` from discovery (an igni server with no Fleet). */
  noGateway?: boolean;
  /** The /v1/me/cloud/events-owner answer; 409 mode_forbids when `modeForbids`. */
  modeForbids?: boolean;
  /** The /v1/sign-in 200 body; defaults to a ready credential. */
  signedIn?: Record<string, unknown>;
  /** A status to answer /v1/sign-in with instead of 200. */
  signInStatus?: number;
  /** Refuse every ws handshake with this status (and `handshakeBody`). */
  handshakeStatus?: number;
  /** The body of a refused handshake. */
  handshakeBody?: string;
  /** The NDJSON lines /v1/commands streams; defaults to a short successful run. */
  commandLines?: Ev[];
  /** A status to answer /v1/commands with instead of 200. */
  commandStatus?: number;
  /** Refuse an approval answer with an error on its own stream (igni said no). */
  refuseApproval?: boolean;
  /**
   * Refuse an answer that changes a call's arguments as igni refuses an edit it
   * will not run (an `error` with the `edit_refused` code): nothing is answered
   * and the run keeps waiting, so the next answer resumes it.
   */
  refuseEdits?: boolean;
  /**
   * Refuse an approval answer as igni refuses one no longer waiting (an `error`
   * with the `unknown_requirement` code), then play the rest of the run: the
   * approval was a cancelled run's, relayed in this one.
   */
  forgetApprovals?: boolean;
  /** When set, a `command` message is answered with this error instead of a result. */
  commandError?: string;
  /** More bearers /v1/connect takes, beside `requireBearer`: a token source's fresh tokens. */
  bearers?: string[];
  /**
   * Seconds a connection lives on its token, as the gateway's do on a token's `exp`:
   * closed `1008 token_expired` then, unless the client sent a fresh token on it.
   */
  lifetime?: number;
  /** `false` plays a gateway from before re-authentication: it says nothing, and closes all the same. */
  reauth?: boolean;
}

/** How the gateway closes a connection whose token ran out. */
export const TOKEN_EXPIRED_REASON = "token_expired: your token expired; connect again with a current one";
/** How the gateway closes a queue-capable connection that waited the organisation's longest wait. */
export const QUEUE_TIMEOUT_REASON = "queue_timeout: waited 5 minutes for room; try again later";

/** How the gateway holds one connection for room: its `queued` frames, then how it ends. */
interface QueueHold {
  frames: Ev[];
  ends: "welcome" | "timeout" | "busy";
  gapMs: number;
}

/** The gateway's refusal of a space that is not the caller's, whatever the reason. */
const NOT_YOUR_SPACE = { error: "not_your_space", error_description: "you have no space by that id" };

/** The space a gateway request names (`?space=`), or `null` for the caller's own producer. */
function spaceIn(url: string | undefined): string | null {
  return new URL(url ?? "/", "http://gateway.test").searchParams.get("space");
}

const DEFAULT_ANSWERS: Record<string, Answer> = {
  get_session_id: "s-default",
  list_sessions: { sessions: [{ session_id: "s-1", title: "one" }] },
  check_for_update: null,
};

/** A running fake. `close()` when done. */
export class FakeIgni {
  readonly server: Server;
  readonly wss: WebSocketServer;
  /** rpc_request answers, by method name — mutable, read live per request. */
  readonly answers: Record<string, Answer>;
  /** Every attach_session the fake answered, by its args. */
  readonly attachCalls: Array<Record<string, unknown>> = [];
  /** Every rpc_request, in order. */
  readonly calls: Array<{ method: string; args: Record<string, unknown>; id: string }> = [];
  /** Every message the client sent, raw. */
  readonly frames: Ev[] = [];
  /** Every approval batch the client sent (its decisions). */
  readonly decisions: Ev[][] = [];
  /** Every token request's form, for asserting the grant. */
  readonly tokenForms: Array<Record<string, string>> = [];
  /** Each space's secrets as an app set them: external id, then name to value. */
  readonly spaceSecrets = new Map<string, Map<string, string>>();
  /** The app's approvals policy, as its org admin set it. */
  appApprovals: { approvals: "ask" | "rules" | "sandbox" } = { approvals: "sandbox" };
  /** The keep-awake windows the fake holds, by producer. */
  readonly keepAwakeWindows = new Map<string, { until: string; seconds: number }>();
  readonly sockets = new Set<WebSocket>();
  /** Workflow runs, as igni keeps and pushes them. */
  readonly workflows = new FakeWorkflows((ev) => this.broadcast(ev));
  /** The space each accepted /v1/connect named, in order; "" for the default one. */
  readonly opened: string[] = [];
  /** The space each /v1/sign-in named, in order; "" for the default one. */
  readonly signedInSpaces: string[] = [];
  /** How many connections were accepted. */
  connections = 0;
  /** Every fresh token taken on an open connection, in order. */
  readonly reauthenticated: string[] = [];
  /** Every fresh token refused on an open connection, in order. */
  readonly reauthRefused: string[] = [];
  /** The subprotocols each handshake offered, in order. */
  readonly offered: string[][] = [];
  private readonly holds: QueueHold[] = [];
  private readonly busy = new Map<string, Array<{ body: Ev; retryAfter: number | null }>>();
  private readonly expiries = new Map<WebSocket, ReturnType<typeof setTimeout>>();
  private paused: { session: string; requirements: Ev[] } | null = null;
  private port = 0;
  private pending: { events: Ev[]; next: number; id: string; session: string } | null = null;
  private projects = new Map<string, string>();
  private seq = 0;

  constructor(private readonly opts: FakeOptions = {}) {
    this.answers = { ...DEFAULT_ANSWERS, ...(opts.answers ?? {}) };
    if (!(opts.answers && "attach_session" in opts.answers)) {
      this.answers.attach_session = (args: Record<string, unknown>) => {
        const id = String(args.session_id || `s-${(this.seq += 1)}`);
        const project = String(args.project_dir || this.projects.get(id) || "");
        this.projects.set(id, project);
        return { session_id: id, project_dir: project };
      };
    }
    this.server = createServer((req, res) => this.http(req, res));
    this.wss = new WebSocketServer({ noServer: true });
    this.server.on("upgrade", (req, socket, head) => {
      const path = (req.url ?? "/").split("?")[0];
      const offered = String(req.headers["sec-websocket-protocol"] ?? "")
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      this.offered.push(offered);
      const busy = this.takeBusy(path);
      if (busy) {
        const body = JSON.stringify(busy.body);
        const wait = busy.retryAfter === null ? "" : `Retry-After: ${busy.retryAfter}\r\n`;
        socket.write(
          `HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\n${wait}` +
            `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
        );
        socket.destroy();
        return;
      }
      if (opts.handshakeStatus) {
        const body = opts.handshakeBody ?? "";
        socket.write(
          `HTTP/1.1 ${opts.handshakeStatus} Refused\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
        );
        socket.destroy();
        return;
      }
      if (path === "/v1/connect" && (opts.requireBearer || opts.bearers)) {
        if (!this.takes(String(req.headers.authorization ?? "").replace(/^Bearer /, ""))) {
          socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
          socket.destroy();
          return;
        }
      }
      if (path === "/v1/connect") {
        const space = spaceIn(req.url);
        if (space !== null && !this.hasSpace(space)) {
          const body = JSON.stringify(NOT_YOUR_SPACE);
          socket.write(
            `HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\n` +
              `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
          );
          socket.destroy();
          return;
        }
        this.opened.push(space ?? "");
      }
      if (path === "/" && opts.requireToken) {
        const protocols = String(req.headers["sec-websocket-protocol"] ?? "");
        if (!protocols.includes(`igni-token.${opts.requireToken}`)) {
          socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
          socket.destroy();
          return;
        }
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => void this.held(ws, offered));
    });
    this.wss.on("headers", (headers) => {
      if (this.saysExpiry) {
        headers.push(`X-Igni-Gateway-Expires-In: ${Math.floor(this.opts.lifetime ?? 0)}`);
      }
    });
  }

  private get saysExpiry(): boolean {
    return this.opts.lifetime !== undefined && this.opts.reauth !== false;
  }

  private hasSpace(id: string): boolean {
    return (this.opts.spaces ?? []).some((space) => space.id === id);
  }

  private takes(token: string): boolean {
    return token === this.opts.requireBearer || (this.opts.bearers ?? []).includes(token);
  }

  /** Close `ws` `token_expired` a lifetime from now. */
  private expireLater(ws: WebSocket): void {
    clearTimeout(this.expiries.get(ws));
    if (this.opts.lifetime === undefined) {
      return;
    }
    this.expiries.set(
      ws,
      setTimeout(() => ws.close(1008, TOKEN_EXPIRED_REASON), this.opts.lifetime * 1000),
    );
  }

  /** The gateway's answer to a fresh token on `ws`: igni never sees it. */
  private reauthenticate(ws: WebSocket, msg: Ev): void {
    const token = String(msg.token ?? "");
    if (this.takes(token)) {
      this.reauthenticated.push(token);
      this.expireLater(ws);
      ws.send(JSON.stringify({ type: "rpc_response", id: msg.id, result: { expires_in: Math.floor(this.opts.lifetime ?? 0) } }));
    } else {
      this.reauthRefused.push(token);
      ws.send(JSON.stringify({ type: "rpc_response", id: msg.id, error: "the token was refused", code: "refused" }));
    }
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  get wsUrl(): string {
    return `ws://127.0.0.1:${this.port}`;
  }

  get httpUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  /** Tell the fake to verify an app's client assertions against this public JWK. */
  setApp(jwk: Jwk): void {
    this.opts.appJwk = jwk;
  }

  /** Broadcast a raw message to every open socket (as igni does). */
  broadcast(ev: Ev): void {
    for (const ws of this.sockets) {
      ws.send(JSON.stringify(ev));
    }
  }

  /** Hold the next `count` connections for room: `frames` before they end as `ends` says. */
  holdNext(
    frames: Ev[],
    opts: { ends?: "welcome" | "timeout"; gapMs?: number; count?: number } = {},
  ): void {
    for (let i = 0; i < (opts.count ?? 1); i++) {
      this.holds.push({ frames, ends: opts.ends ?? "welcome", gapMs: opts.gapMs ?? 0 });
    }
  }

  /** Answer the next `count` handshakes or calls on `path` `503` with `body` and `Retry-After`. */
  answerBusy(path: string, body: Ev, opts: { retryAfter?: number | null; count?: number } = {}): void {
    const waiting = this.busy.get(path) ?? [];
    for (let i = 0; i < (opts.count ?? 1); i++) {
      waiting.push({ body, retryAfter: opts.retryAfter === undefined ? 5 : opts.retryAfter });
    }
    this.busy.set(path, waiting);
  }

  /** Send `frames` then a new `welcome` on every open socket: igni moved, after waiting for room. */
  requeue(frames: Ev[], clientId = "c-requeued"): void {
    for (const frame of frames) {
      this.broadcast(frame);
    }
    this.move(clientId);
  }

  private takeBusy(path: string): { body: Ev; retryAfter: number | null } | undefined {
    return this.busy.get(path)?.shift();
  }

  /** Hold `ws` for room as the next hold says, then say welcome — or close it. */
  private async held(ws: WebSocket, offered: string[]): Promise<void> {
    const hold = this.holds.shift();
    if (hold) {
      if (!offered.includes("igni.queue.v1")) {
        this.connections += 1;
        ws.close(1013, "busy, retry");
        return;
      }
      for (const [index, frame] of hold.frames.entries()) {
        if (index && hold.gapMs) {
          await new Promise((resolve) => setTimeout(resolve, hold.gapMs));
        }
        ws.send(JSON.stringify(frame));
      }
      if (hold.ends === "timeout") {
        this.connections += 1;
        ws.close(1013, QUEUE_TIMEOUT_REASON);
        return;
      }
    }
    this.connected(ws);
  }

  /** Send a second `welcome` on every open socket: igni moved behind the gateway. */
  move(clientId = "c-moved"): void {
    this.broadcast({ type: "welcome", client_id: clientId });
  }

  /** Drop every open socket, as a network that fails does; the server stays up. */
  dropSockets(): void {
    for (const ws of this.sockets) {
      ws.terminate();
    }
  }

  async close(): Promise<void> {
    for (const timer of this.expiries.values()) {
      clearTimeout(timer);
    }
    for (const ws of this.sockets) {
      ws.close();
    }
    this.wss.close();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private connected(ws: WebSocket): void {
    this.connections += 1;
    this.sockets.add(ws);
    this.expireLater(ws);
    ws.on("close", () => {
      this.sockets.delete(ws);
      clearTimeout(this.expiries.get(ws));
    });
    ws.send(JSON.stringify({ type: "welcome", client_id: "c-1" }));
    ws.on("message", (data) => void this.onMessage(ws, String(data)));
  }

  private async onMessage(ws: WebSocket, raw: string): Promise<void> {
    const msg = JSON.parse(raw) as Record<string, unknown>;
    const type = String(msg.type ?? "");
    if (type === "gateway_reauth" && this.saysExpiry) {
      this.reauthenticate(ws, msg);
      return;
    }
    this.frames.push(msg);
    if (type === "rpc_request") {
      await this.answer(ws, msg);
    } else if (type === "user_message") {
      this.playRun(ws, String(msg.id ?? ""), String(msg.session_id ?? ""), String(msg.text ?? ""));
    } else if (type === "hitl_response_batch") {
      this.decisions.push((msg.decisions as Ev[]) ?? []);
      if (this.opts.refuseEdits && ((msg.decisions as Ev[]) ?? []).some((d) => d.edited_args)) {
        ws.send(
          JSON.stringify({
            type: "error",
            id: msg.id,
            session_id: msg.session_id,
            text: "the edited arguments do not fit the tool",
            code: "edit_refused",
          }),
        );
        ws.send(JSON.stringify({ type: "stream_end", id: msg.id, session_id: msg.session_id }));
        return;
      }
      if (this.opts.refuseApproval) {
        ws.send(JSON.stringify({ type: "error", id: msg.id, session_id: msg.session_id, text: "igni refused" }));
        return;
      }
      if (this.opts.forgetApprovals) {
        for (const decision of (msg.decisions as Ev[]) ?? []) {
          ws.send(
            JSON.stringify({
              type: "error",
              id: msg.id,
              session_id: msg.session_id,
              text: `Unknown requirement: ${String(decision.requirement_id ?? "")}`,
              code: "unknown_requirement",
            }),
          );
        }
        ws.send(JSON.stringify({ type: "stream_end", id: msg.id, session_id: msg.session_id }));
        if (this.pending) {
          void this.stream(ws);
        }
        return;
      }
      this.resume(ws, String(msg.id ?? ""), String(msg.session_id ?? ""));
    } else if (type === "command") {
      if (this.opts.commandError) {
        ws.send(JSON.stringify({ type: "error", id: msg.id, text: this.opts.commandError }));
      } else {
        ws.send(JSON.stringify({ type: "command_result", id: msg.id, content: "ok", action: "" }));
      }
    }
  }

  private async answer(ws: WebSocket, msg: Record<string, unknown>): Promise<void> {
    const method = String(msg.method ?? "");
    const args = (msg.args as Record<string, unknown>) ?? {};
    this.calls.push({ method, args, id: String(msg.id ?? "") });
    if (method === "attach_session") {
      this.attachCalls.push(args);
    }
    if (method === "list_session_states" && !(method in this.answers)) {
      ws.send(JSON.stringify({ type: "rpc_response", id: msg.id, result: this.states() }));
      return;
    }
    const canned = method in this.answers ? this.answers[method] : null;
    let result: unknown = canned;
    if (typeof canned === "function") {
      result = await (canned as (a: Record<string, unknown>) => unknown | Promise<unknown>)(args);
    } else if (this.workflows.plays(method) && !(method in this.answers)) {
      result = this.workflows.answer(method, args, String(msg.session_id ?? ""));
    }
    const asMessage = METHODS[method]?.reply === "message";
    if (isErrorAnswer(result)) {
      if (asMessage) {
        ws.send(JSON.stringify({ type: "error", id: msg.id, text: result.error }));
      } else {
        ws.send(JSON.stringify({ type: "rpc_response", id: msg.id, error: result.error, code: result.code }));
      }
      return;
    }
    if (asMessage) {
      const body = result && typeof result === "object" ? result : {};
      ws.send(JSON.stringify({ ...(body as object), type: `${method}_result`, id: msg.id }));
    } else {
      ws.send(JSON.stringify({ type: "rpc_response", id: msg.id, result }));
    }
    for (const push of this.opts.streamPushes?.[method] ?? []) {
      ws.send(JSON.stringify({ type: "push_notification", channel: push.channel, payload: push.payload }));
    }
    const attached = (result as { session_id?: string } | null)?.session_id;
    if (method === "attach_session" && this.paused && this.paused.session === attached) {
      // As igni does: an attach shows the session's waiting approvals again, with its id.
      ws.send(JSON.stringify({ type: "run_paused", id: msg.id, session_id: attached, run_id: "r-1", requirements: this.paused.requirements }));
      ws.send(JSON.stringify({ type: "stream_end", id: msg.id, session_id: attached }));
    }
  }

  /** Each session doing something, as `list_session_states` answers. */
  private states(): Record<string, unknown> {
    const sessions: Ev[] = [];
    if (this.paused) {
      sessions.push({ session_id: this.paused.session, state: "waiting", waiting_approvals: this.paused.requirements.length });
    } else if (this.pending) {
      sessions.push({ session_id: this.pending.session, state: "running" });
    }
    return { sessions };
  }

  private playRun(ws: WebSocket, id: string, session: string, text: string): void {
    if (this.opts.runScript) {
      this.pending = { events: this.opts.runScript(text), next: 0, id, session };
      void this.stream(ws);
      return;
    }
    const run = this.opts.run ?? { chunks: ["hello"] };
    const send = (ev: Ev) => ws.send(JSON.stringify({ session_id: session, id, ...ev }));
    send({ type: "run_started", run_id: id });
    for (const chunk of run.chunks ?? []) {
      send({ type: "content_delta", run_id: id, text: chunk });
    }
    if (run.pause) {
      this.pending = { events: [], next: 0, id, session };
      send({ type: "run_paused", run_id: id, requirements: run.pause });
      return;
    }
    this.endRun(ws, id, session, run);
  }

  private resume(ws: WebSocket, hitlId: string, session: string): void {
    if (this.opts.runScript && this.pending) {
      this.paused = null;
      void this.stream(ws, hitlId);
      return;
    }
    const id = this.pending?.id ?? "";
    const run = this.opts.run ?? {};
    const send = (ev: Ev) => ws.send(JSON.stringify({ session_id: session, id, ...ev }));
    for (const chunk of run.afterApproval ?? ["done"]) {
      send({ type: "content_delta", run_id: id, text: chunk });
    }
    this.endRun(ws, id, session, run);
    ws.send(JSON.stringify({ type: "stream_end", id: hitlId, session_id: session }));
  }

  /**
   * Walk the scripted events, pausing at a run_paused until an answer resumes it. A
   * `{type: "delay", seconds}` step waits; what follows it goes to every socket open
   * then, as igni broadcasts — none while the socket is down.
   */
  private async stream(ws: WebSocket, hitlId = ""): Promise<void> {
    const s = this.pending!;
    let to: WebSocket[] = [ws];
    // As igni does: what a run streams after an answer carries the answer's id.
    const id = hitlId || s.id;
    const send = (ev: Ev) => {
      for (const socket of to) {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify({ session_id: s.session, id, run_id: s.id, ...ev }));
        }
      }
    };
    for (let i = s.next; i < s.events.length; i++) {
      const ev = s.events[i];
      if (ev.type === "delay") {
        await new Promise((r) => setTimeout(r, Number(ev.seconds) * 1000));
        to = [...this.sockets];
        continue;
      }
      send(ev);
      if (ev.type === "run_paused") {
        s.next = i + 1;
        this.paused = { session: s.session, requirements: (ev.requirements as Ev[]) ?? [] };
        if (this.opts.forgetApprovals) {
          return; // a cancelled run's approval, relayed: this run's stream goes on
        }
        send({ type: "stream_end" }); // a pause ends its stream; the answer opens the next
        return;
      }
    }
    send({ type: "stream_end" });
    this.pending = null;
  }

  private endRun(ws: WebSocket, id: string, session: string, run: RunScript): void {
    const send = (ev: Ev) => ws.send(JSON.stringify({ session_id: session, id, ...ev }));
    if (run.error) {
      send({ type: "run_error", run_id: id, error: run.error });
    } else {
      send({ type: "run_completed", run_id: id, duration: 1 });
    }
    send({ type: "stream_end" });
    this.pending = null;
  }

  // ── HTTP: gateway + igni server ──

  private http(req: IncomingMessage, res: ServerResponse): void {
    const path = (req.url ?? "/").split("?")[0];
    const busy = this.takeBusy(path);
    if (busy) {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (busy.retryAfter !== null) {
        headers["Retry-After"] = String(busy.retryAfter);
      }
      res.writeHead(503, headers);
      res.end(JSON.stringify(busy.body));
      return;
    }
    if (path === "/v1/me") {
      if (this.opts.meStatus && this.opts.meStatus !== 200) {
        res.writeHead(this.opts.meStatus, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ detail: "no" }));
        return;
      }
      return this.json(res, this.opts.me ?? { producer: "person:p1", org: "o1", group: null, expires_at: 0, vm: { state: "running", signed_in: true } });
    }
    if (path === "/v1/me/cloud/events-owner") {
      if (this.opts.modeForbids) {
        res.writeHead(409, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "mode_forbids" }));
        return;
      }
      return this.json(res, this.opts.cloud ?? this.defaultCloud());
    }
    if (path === "/v1/me/cloud") {
      return this.cloud(res);
    }
    if (path === "/v1/sign-in") {
      return this.signIn(res, spaceIn(req.url));
    }
    if (path === "/v1/commands") {
      return this.commands(res);
    }
    if (path === "/.well-known/openid-configuration") {
      const body: Record<string, unknown> = { issuer: this.opts.issuer ?? this.httpUrl };
      if (!this.opts.noGateway) {
        body.igni_gateway = this.httpUrl;
      }
      return this.json(res, body);
    }
    if (path === "/v1/oauth/token") {
      return this.token(req, res);
    }
    if (/^\/v1\/apps\/[^/]+\/approvals$/.test(path)) {
      return this.json(res, this.appApprovals);
    }
    const keepAwake = /^\/v1\/apps\/([^/]+)\/keep-awake$/.exec(path);
    if (keepAwake) {
      return this.keepAwake(req, res, { kind: "app", id: decodeURIComponent(keepAwake[1]) });
    }
    const spaceKeepAwake = /^\/v1\/apps\/[^/]+\/spaces\/([^/]+)\/keep-awake$/.exec(path);
    if (spaceKeepAwake) {
      const externalId = decodeURIComponent(spaceKeepAwake[1]);
      return this.keepAwake(req, res, { kind: "space", id: `sp-${externalId}` });
    }
    const secrets = /^\/v1\/apps\/[^/]+\/spaces\/([^/]+)\/secrets(?:\/([^/]+))?$/.exec(path);
    if (secrets) {
      return this.secrets(req, res, decodeURIComponent(secrets[1]), secrets[2] ?? "");
    }
    const spaces = /^\/v1\/apps\/[^/]+\/spaces(?:\/(.+))?$/.exec(path);
    if (spaces) {
      return this.spaces(req, res, spaces[1] ? decodeURIComponent(spaces[1]) : "");
    }
    res.writeHead(404).end();
  }

  /** The keep-awake window of a producer: `PUT` holds it, `GET` reads it, `DELETE` gives it up. */
  private keepAwake(req: IncomingMessage, res: ServerResponse, producer: { kind: string; id: string }): void {
    const key = `${producer.kind}:${producer.id}`;
    const held = this.keepAwakeWindows.get(key);
    if (req.method === "PUT") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        let wanted: { seconds?: number } = {};
        try {
          wanted = JSON.parse(body || "{}") as { seconds?: number };
        } catch {
          res.writeHead(422, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ detail: "not JSON" }));
          return;
        }
        const seconds = typeof wanted.seconds === "number" ? wanted.seconds : 0;
        if (seconds < 1) {
          res.writeHead(422, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ detail: "seconds must be 1 or more" }));
          return;
        }
        const until = new Date(Date.now() + seconds * 1000).toISOString();
        this.keepAwakeWindows.set(key, { until, seconds });
        this.json(res, { producer, keep_awake_until: until, seconds });
      });
      return;
    }
    if (req.method === "GET") {
      if (!held) {
        res.writeHead(404).end();
        return;
      }
      this.json(res, { producer, keep_awake_until: held.until, seconds: held.seconds });
      return;
    }
    if (req.method === "DELETE") {
      this.keepAwakeWindows.delete(key);
      res.writeHead(204).end();
      return;
    }
    res.writeHead(404).end();
  }

  private spaces(req: IncomingMessage, res: ServerResponse, externalId: string): void {
    if (req.method === "GET" && !externalId) {
      return this.json(res, { spaces: [{ space_id: "sp-1", external_id: "u1" }], next: null });
    }
    if (externalId === "missing" && req.method === "GET") {
      res.writeHead(404).end();
      return;
    }
    if (externalId === "refused") {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: "no" }));
      return;
    }
    if (req.method === "DELETE") {
      res.writeHead(204).end();
      return;
    }
    this.json(res, { space_id: `sp-${externalId}`, external_id: externalId, app_id: "app-1", org_id: "o1" });
  }

  private secrets(req: IncomingMessage, res: ServerResponse, externalId: string, name: string): void {
    const held = this.spaceSecrets.get(externalId) ?? new Map<string, string>();
    this.spaceSecrets.set(externalId, held);
    if (req.method === "GET") {
      return this.json(res, { secrets: [...held.keys()].map((n) => ({ name: n })) });
    }
    if (req.method === "DELETE") {
      res.writeHead(held.delete(name) ? 204 : 404).end();
      return;
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (name === "PATH") {
        res.writeHead(422, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ detail: "PATH is reserved" }));
        return;
      }
      held.set(name, (JSON.parse(body) as { value: string }).value);
      res.writeHead(204).end();
    });
  }

  private defaultCloud(): Record<string, unknown> {
    return {
      cloud: "available",
      reason: null,
      gateway_url: this.httpUrl,
      mode: "local_and_cloud",
      events_owner: "local",
      group: { id: "g1", name: "Eng" },
      producer: "person:p1",
      ...(this.opts.spaces === null ? {} : { spaces: this.spaceRows() }),
    };
  }

  /** The person's spaces as igni server lists them: their default one first. */
  private spaceRows(): Ev[] {
    const row = (id: string, name: string, profile: string, isDefault: boolean): Ev => ({
      id,
      name,
      is_default: isDefault,
      producer: isDefault ? "person:p1" : `space:${id}`,
      profile: { id: `p-${profile.toLowerCase()}`, name: profile },
      profile_note: null,
      created_at: "2026-01-01T00:00:00Z",
      last_used_at: null,
    });
    return [
      row("default-p1", "Default", "Standard", true),
      ...(this.opts.spaces ?? []).map((s) => row(s.id, s.name ?? s.id, s.profile ?? "Standard", false)),
    ];
  }

  private cloud(res: ServerResponse): void {
    if (this.opts.cloudStatus && this.opts.cloudStatus !== 200) {
      res.writeHead(this.opts.cloudStatus, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: "refused" }));
      return;
    }
    this.json(res, this.opts.cloud ?? this.defaultCloud());
  }

  private signIn(res: ServerResponse, space: string | null): void {
    if (space !== null && !this.hasSpace(space)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify(NOT_YOUR_SPACE));
      return;
    }
    if (this.opts.signInStatus && this.opts.signInStatus !== 200) {
      res.writeHead(this.opts.signInStatus, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "group_local_only", detail: "local only" }));
      return;
    }
    this.signedInSpaces.push(space ?? "");
    this.json(
      res,
      this.opts.signedIn ?? { producer: space === null ? "person:p1" : `space:${space}`, node: "n1", how: "cold", credential: { state: "ready" } },
    );
  }

  private commands(res: ServerResponse): void {
    if (this.opts.commandStatus && this.opts.commandStatus !== 200) {
      res.writeHead(this.opts.commandStatus, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "group_local_only", detail: "refused" }));
      return;
    }
    const lines = this.opts.commandLines ?? [
      { command: { command_id: "cmd-1", state: "running" } },
      { woken: { how: "cold", node: "n1" } },
      { stream: "stdout", data_b64: Buffer.from("hi\n").toString("base64") },
      { done: true, exit_code: 0, duration_ms: 5 },
    ];
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    for (const line of lines) {
      res.write(JSON.stringify(line) + "\n");
    }
    res.end();
  }

  private token(req: IncomingMessage, res: ServerResponse): void {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const form = Object.fromEntries(new URLSearchParams(body)) as Record<string, string>;
      this.tokenForms.push(form);
      if (form.grant_type === "client_credentials" && this.opts.appJwk) {
        if (!this.verifyAssertion(form.client_assertion ?? "")) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "invalid_client", error_description: "bad assertion" }));
          return;
        }
      }
      this.json(res, { access_token: `tok-${form.grant_type}`, expires_in: 900 });
    });
  }

  private verifyAssertion(jwt: string): boolean {
    const [header, payload, signature] = jwt.split(".");
    if (!header || !payload || !signature) {
      return false;
    }
    const jwk = this.opts.appJwk!;
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as { aud?: string };
    if (claims.aud !== (this.opts.issuer ?? this.httpUrl)) {
      return false;
    }
    // As igni server does: the algorithm follows the registered key, never the header.
    const ec = jwk.kty === "EC";
    const head = JSON.parse(Buffer.from(header, "base64url").toString()) as { alg?: string; kid?: string };
    if (head.alg !== (ec ? "ES256" : "RS256")) {
      return false;
    }
    const key = ec
      ? { kty: "EC", crv: jwk.crv, x: jwk.x, y: jwk.y }
      : { kty: "RSA", n: jwk.n, e: jwk.e };
    const ok = createVerify(ec ? "SHA256" : "RSA-SHA256")
      .update(`${header}.${payload}`)
      .verify(
        { key: key as never, format: "jwk", ...(ec ? { dsaEncoding: "ieee-p1363" as const } : {}) },
        Buffer.from(signature, "base64url"),
      );
    const members = ec
      ? { crv: jwk.crv, kty: "EC", x: jwk.x, y: jwk.y }
      : { e: jwk.e, kty: "RSA", n: jwk.n };
    const thumbprint = createHash("sha256").update(JSON.stringify(members)).digest("base64url");
    return ok && head.kid === (jwk.kid || thumbprint);
  }

  private json(res: ServerResponse, body: unknown): void {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  }
}

/** An answer shaped `{ error, code? }` makes the fake reply with an rpc error. */
/** An answer that is igni's refusal: `{ error, code? }` and nothing else (a result may carry an `error` field). */
function isErrorAnswer(value: unknown): value is { error: string; code?: string } {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as { error?: unknown }).error === "string" &&
    Object.keys(value as object).every((key) => key === "error" || key === "code")
  );
}
