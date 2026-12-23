// The host's backend for the end-to-end test, written the way chat-react's
// README tells a host to: one igni session per page, held here; the chat's
// run events to the page over Server-Sent Events and its commands over POST
// through `relay`, the terminal's and the files' among them; the workflows and
// schedules screens over the same session with igni-client's own calls. The page
// never connects to igni.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import {
  ApprovalRequested,
  Decision,
  IgniClient,
  Local,
  relay,
  RelayRefused,
  type ChatRelay,
  type RelayCommand,
  type Session,
} from "../../packages/igni-client/dist/index.js";

const PORT = Number(process.env.HOST_PORT ?? 8787);
const DEBUG = process.env.HOST_DEBUG === "1";
const ORIGIN = process.env.PAGE_ORIGIN ?? "http://localhost:5299";
const projectDir = process.env.IGNI_PROJECT_DIR;
if (!projectDir) throw new Error("IGNI_PROJECT_DIR names the project the backend serves");

// In a cloud VM igni says whether the terminal and the files are open, and the host
// leaves both options out. Elsewhere the host must say yes itself: HOST_OPENS lists them.
const opens = process.env.HOST_OPENS?.split(",");
const workspace = opens
  ? { mayUseTerminal: () => opens.includes("terminal"), mayReadFiles: () => opens.includes("files") }
  : {};

const igni = await new IgniClient(new Local({ projectDir })).connect();

interface Page {
  chat: ChatRelay;
  /** The page's event stream; ended by `/drop`. */
  stream: ServerResponse;
  screens: Set<ServerResponse>;
  waiting: Map<string, ApprovalRequested>;
  watching?: Session;
}
const pages = new Map<string, Page>();
/** The session a page was in, for when its stream drops and the browser opens it again. */
const left = new Map<string, Session>();

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
}

function sse(res: ServerResponse): void {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    "access-control-allow-origin": ORIGIN,
  });
}

/** The session's own messages, for the screens: workflow events and their approvals. */
function watch(page: Page): void {
  const session = page.chat.current;
  if (page.watching === session) return;
  page.watching = session;
  void (async () => {
    for await (const item of session.events()) {
      if (page.watching !== session) return;
      let event: Record<string, unknown>;
      if (item instanceof ApprovalRequested) {
        page.waiting.set(item.run_id, item);
        event = { ...item.paused };
      } else {
        event = { ...(item as unknown as Record<string, unknown>) };
      }
      for (const res of page.screens) res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  })();
}

/** One call a screen makes, on the page's session. */
async function screen(page: Page, call: Record<string, unknown>): Promise<unknown> {
  const s = page.chat.current;
  const a = call as Record<string, any>;
  switch (a.op) {
    case "secret_names":
      return (await s.secret_names()).names;
    case "workflows.list":
      return s.workflows.list();
    case "workflows.runs":
      return s.workflows.runs();
    case "workflows.get":
      return s.workflows.get(a.id);
    case "workflows.run":
      return s.workflows.run(a.name, a.args ?? {}, null, a.secrets ?? null).result();
    case "workflows.cancel":
      return (await s.workflows.cancel(a.id).result()) !== null;
    case "workflows.retry":
      return s.workflows.retry(a.id).result();
    case "workflows.approve": {
      const request = page.waiting.get(a.run_id);
      if (!request) throw new RelayRefused("Nothing of this run is waiting for an answer.");
      await request.decide(
        new Map(
          (a.decisions as any[]).map((d) => [d.requirement_id, new Decision(d.action, d.choice, d.edited_args ?? null)]),
        ),
      );
      page.waiting.delete(a.run_id);
      return { ok: true };
    }
    case "schedules.list":
      return s.scheduler.list(true);
    case "schedules.runs":
      return s.scheduler.runs(a.id);
    case "schedules.create": {
      const t = a.spec;
      return s.scheduler.create(t.description, t.cron, t.permission_mode, t.retries, t.secrets, t.time_zone, t.when, t.workflow, t.workflow_args);
    }
    case "schedules.update": {
      const t = a.spec;
      return s.scheduler.update(t.description, a.id, t.cron, t.permission_mode, t.retries, t.secrets, t.time_zone, t.when, t.workflow, t.workflow_args);
    }
    case "schedules.remove":
      return s.scheduler.delete(a.id);
    case "schedules.run_now": {
      // igni-client has no "run this task now": a workflow task starts its workflow,
      // a prompt task runs its prompt (igni's execute_scheduled_task takes only a prompt).
      const t = a.task;
      if (t.workflow) return s.workflows.run(t.workflow, t.workflow_args ?? {}, null, t.secrets ?? null).result();
      return s.scheduler.execute(t.description).result();
    }
    case "schedules.cancel":
      return s.scheduler.cancel(a.id);
    default:
      throw new RelayRefused(`Unknown call ${String(a.op)}`);
  }
}

async function answer(res: ServerResponse, work: () => Promise<unknown>): Promise<void> {
  try {
    const value = await work();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value ?? null));
  } catch (error) {
    const refused = error instanceof RelayRefused;
    res
      .writeHead(refused ? 403 : 500, { "content-type": "application/json" })
      .end(
        JSON.stringify({
          error: error instanceof Error ? error.message : String(error),
          code: refused ? error.code : null,
        }),
      );
  }
}

createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", ORIGIN);
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  const url = new URL(req.url ?? "/", "http://localhost");
  const id = url.searchParams.get("page") ?? "";
  if (req.method === "OPTIONS") {
    res.end();
    return;
  }
  if (req.method === "GET" && url.pathname === "/events") {
    sse(res);
    const session = left.get(id) ?? (await igni.sessions.create());
    const page: Page = {
      stream: res,
      chat: relay(
        session,
        {
          send: (event) => {
            if (DEBUG) console.log("event", JSON.stringify(event).slice(0, 300));
            res.write(`data: ${JSON.stringify(event)}\n\n`);
          },
        },
        { sessions: igni.sessions, mayApprove: () => true, mayChangeMode: () => true, ...workspace },
      ),
      screens: pages.get(id)?.screens ?? new Set(),
      waiting: new Map(),
    };
    pages.set(id, page);
    watch(page);
    // A named event, not a chat message: the page waits for it before its first command.
    res.write(`event: ready\ndata: ${JSON.stringify({ session_id: session.id })}\n\n`);
    req.on("close", () => {
      left.set(id, page.chat.current);
      page.chat.close();
      if (pages.get(id) === page) pages.delete(id);
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/screen-events") {
    sse(res);
    const page = pages.get(id);
    if (page) page.screens.add(res);
    req.on("close", () => page?.screens.delete(res));
    return;
  }
  const page = pages.get(id);
  if (req.method === "POST" && url.pathname === "/command") {
    const command = (await body(req)) as unknown as RelayCommand;
    if (DEBUG) console.log("command", JSON.stringify(command).slice(0, 300));
    await answer(res, async () => {
      if (!page) throw new RelayRefused("This page is not connected.");
      const result = await page.chat.apply(command);
      watch(page);
      return result;
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/screen") {
    const call = await body(req);
    await answer(res, async () => {
      if (!page) throw new RelayRefused("This page is not connected.");
      return screen(page, call);
    });
    return;
  }
  // The test's own doors: end a page's stream, as a network that broke would, and
  // send a raw call past the relay's own refusals, as a host's back end may.
  if (req.method === "POST" && url.pathname === "/drop") {
    page?.stream.end();
    res.end("null");
    return;
  }
  if (req.method === "POST" && url.pathname === "/rpc") {
    const { method, args } = (await body(req)) as { method: string; args: Record<string, unknown> };
    const asked = page?.chat.current.caller.rpc(method, args);
    const outcome = await Promise.resolve(asked).then(
      (value) => ({ ok: value ?? null }),
      (error: { detail?: string; message: string; code?: string }) => ({ refused: error.detail ?? error.message, code: error.code ?? null }),
    );
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(outcome));
    return;
  }
  if (req.method === "GET" && url.pathname === "/session") {
    await answer(res, async () => ({ id: page?.chat.current.id ?? null }));
    return;
  }
  res.writeHead(404).end();
}).listen(PORT, () => console.log(`host on http://localhost:${PORT}`));
