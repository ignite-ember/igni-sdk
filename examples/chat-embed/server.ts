// The host's backend: one igni session per page, its run events to the page
// over Server-Sent Events, the page's commands over POST. Run it with
//   npx tsx examples/chat-embed/server.ts
// beside an igni the desktop app started (Local, from the project directory),
// and open http://localhost:5173 (served by `npx vite examples/chat-embed`).

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import { IgniClient, Local, relay, RelayRefused, type ChatRelay, type RelayCommand, type Session } from "@ignite-ember/igni-client";

const PORT = Number(process.env.PORT ?? 8787);

// A program attached through the lockfile answers approvals only with an
// approver token from igni's window (`/programs`, or IGNI_APPROVER_TOKEN).
// Through Fleet (`new Fleet(url, …)`) every connection may.
const target = new Local({ projectDir: process.env.IGNI_PROJECT_DIR ?? "." });

// Whether the person on the page may answer tool calls: in a real host, the
// host's own rule for the signed-in person. Here, an environment switch.
const PEOPLE_MAY_APPROVE = process.env.CHAT_MAY_APPROVE === "1";

// Whether that person may open a terminal and the project's files. In a Fleet VM
// leave both out: the VM's profile decides. Here igni runs on this machine, so the
// host must say yes itself: a terminal is a shell as whoever started igni. Beside the
// desktop app igni gives a program none; one started by hand with
// IGNI_DEV_NO_WS_TOKEN=1 does.
const PEOPLE_MAY_USE_TERMINAL = process.env.CHAT_MAY_USE_TERMINAL === "1";
const PEOPLE_MAY_READ_FILES = process.env.CHAT_MAY_READ_FILES === "1";

const igni = await new IgniClient(target).connect();
const pages = new Map<string, { chat: ChatRelay; stream: ServerResponse }>();
// The session a page was in: a browser opens a dropped stream again by itself, and the
// page's conversation and shells are still there. A real host forgets it after a while.
const left = new Map<string, Session>();

async function body(req: IncomingMessage): Promise<RelayCommand> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as RelayCommand;
}

createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "http://localhost:5173");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  const url = new URL(req.url ?? "/", "http://localhost");
  const page = url.searchParams.get("page") ?? "";
  if (req.method === "OPTIONS") {
    res.end();
  } else if (req.method === "GET" && url.pathname === "/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const session = left.get(page) ?? (await igni.sessions.create());
    const chat = relay(
      session,
      { send: (event) => void res.write(`data: ${JSON.stringify(event)}\n\n`) },
      {
        sessions: igni.sessions,
        mayApprove: () => PEOPLE_MAY_APPROVE,
        mayChangeMode: () => PEOPLE_MAY_APPROVE,
        mayUseTerminal: () => PEOPLE_MAY_USE_TERMINAL,
        mayReadFiles: () => PEOPLE_MAY_READ_FILES,
      },
    );
    pages.set(page, { chat, stream: res });
    // The page waits for this before its first command: until now there was no session to carry it.
    res.write(`event: ready\ndata: {}\n\n`);
    req.on("close", () => {
      left.set(page, chat.current);
      chat.close();
      if (pages.get(page)?.chat === chat) pages.delete(page);
    });
  } else if (req.method === "POST" && url.pathname === "/command") {
    const open = pages.get(page);
    try {
      if (!open) throw new RelayRefused("This page is not connected.");
      const answer = await open.chat.apply(await body(req));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer ?? null));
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
  } else {
    res.writeHead(404).end();
  }
}).listen(PORT, () => console.log(`chat-embed backend on http://localhost:${PORT}`));
