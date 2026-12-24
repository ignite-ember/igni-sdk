# chat-embed

igni's chat inside a plain React app, drawn by `@ignite-ember/chat-react`, with no igni shell and no iframe. The page never connects to igni. The host's backend holds the session and relays it with `relay` from `@ignite-ember/igni-client`.

```
browser (Chat + httpTransport) ──SSE events / POST commands──▶ server.ts (relay) ──▶ igni
```

- `server.ts`: one igni session per page. Run events go out as Server-Sent Events and the page's commands come in as `POST /command`.
- `src/httpTransport.ts`: the page's transports over that backend, for the chat, the files and the terminal.
- `src/main.tsx`: `<Chat>` with a tool slot for `read_file`, and `<Files>` and `<Terminal>` beside it where they are open.

Run it, with igni's desktop app open on the project:

```sh
npm run build                                   # the packages' dist
IGNI_PROJECT_DIR=~/code/my-project npx tsx examples/chat-embed/server.ts
npx vite examples/chat-embed                 # http://localhost:5173
```

## Approvals

The page answers an approval only when two things hold:

- **igni lets the connection answer.** Through Fleet every connection may. A program attached locally may only with an approver token from igni's window: type `/programs` there and set `IGNI_APPROVER_TOKEN`.
- **The host lets the person answer.** That is the relay's `mayApprove`. Here it is the `CHAT_MAY_APPROVE=1` switch. Left out, the relay refuses every approval.

## The files and the terminal

igni runs on your own machine here, so the server opens neither until you say so:

- `CHAT_MAY_READ_FILES=1` shows the project's files, read-only.
- `CHAT_MAY_USE_TERMINAL=1` opens a terminal: a shell on this machine, as whoever started igni. It also needs an igni that gives a program one. Beside the desktop app igni gives none; an igni started by hand with `IGNI_DEV_NO_WS_TOKEN=1` does.

In a Fleet VM leave both options out of the relay. The VM's profile on igni server decides, and the page follows it.
