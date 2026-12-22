# chat-embed

igni's chat inside a plain React app, drawn by `@ignite-ember/chat-react`, with no igni shell and no iframe. The page never connects to igni. The host's backend holds the session and relays it with `relay` from `@ignite-ember/igni-client`.

```
browser (Chat + httpTransport) ──SSE events / POST commands──▶ server.ts (relay) ──▶ igni
```

- `server.ts`: one igni session per page. Run events go out as Server-Sent Events and the page's commands come in as `POST /command`.
- `src/httpTransport.ts`: the page's `ChatTransport` over that backend.
- `src/main.tsx`: `<Chat>` with a tool slot for `read_file`.

Run it, with igni's desktop app open on the project:

```sh
npm run build                                   # the packages' dist
IGNI_PROJECT_DIR=~/code/my-project npx tsx examples/chat-embed/server.ts
npx vite examples/chat-embed/ui                 # http://localhost:5173
```

## Approvals

The page answers an approval only when two things hold:

- **igni lets the connection answer.** Through Fleet every connection may. A program attached locally may only with an approver token from igni's window: type `/programs` there and set `IGNI_APPROVER_TOKEN`.
- **The host lets the person answer.** That is the relay's `mayApprove`. Here it is the `CHAT_MAY_APPROVE=1` switch. Left out, the relay refuses every approval.
