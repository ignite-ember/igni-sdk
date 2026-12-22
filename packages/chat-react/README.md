# `@ignite-ember/chat-react`

This package is igni's chat window as React components, for a host's own app. It draws the conversation from igni's run events, which the host's backend relays. The page never connects to igni, and there is no igni shell or iframe.

It is a copy of the chat part of igni's desktop app: the same messages, tool cards, approval card, plan card, markdown and code blocks. App-only parts are left out (the window model, slash commands, dialogs). In their place are props and slots.

```bash
npm install @ignite-ember/chat-react @ignite-ember/ui-react react-markdown remark-gfm
```

```tsx
import { Chat } from "@ignite-ember/chat-react";
import "@ignite-ember/chat-react/chat.css";
import "highlight.js/styles/github-dark-dimmed.css"; // any highlight.js theme

<Chat transport={myTransport} />;
```

The backend half is `relay` in `@ignite-ember/igni-client`. [`examples/chat-embed`](../../examples/chat-embed) shows both halves: a React page and a small Node server.

## The transport

The page talks to the host's own backend through a `ChatTransport` the host writes. It can run over SSE, WebSocket, or whatever the host already has.

```ts
interface ChatTransport {
  subscribe(onEvent: (event: ChatEvent) => void): () => void; // igni's events, as relayed
  send(text: string, attachments: Attachment[]): Promise<void>;
  retry(text: string): Promise<void>; // the last prompt, again
  approve(runId: string, decisions: ApprovalDecision[]): Promise<void>;
  cancel(): Promise<void>;
  upload(file: File): Promise<Attachment>; // { name, path } igni reads
  listThreads?(): Promise<Thread[]>;
  openThread?(threadId: string): Promise<HistoryTurn[]>;
  decidePlan?(runId: string, decision: "approve" | "dismiss"): Promise<void>;
}
```

- **Events in.** These are igni's `ServerEvent` shapes from `@ignite-ember/igni-client`, as JSON: `content_delta`, `tool_started` / `tool_completed` / `tool_error`, `run_started` / `run_completed` / `run_error`, `run_paused`, `requirement_details` / `requirement_resolved`, `info` / `error`, and `push_notification` (plans, todos, Visualize). Any other type is ignored. `events.ts` writes them out so the browser needs no Node package, and a type test keeps them assignable from igni-client's own types.
- **Commands out.** Each one is a promise. A rejected `send` shows its message in the conversation. The relay in igni-client takes these commands as JSON (`RelayCommand`) and carries them out on the session.

`relay(session, sink, { sessions, mayApprove })` forwards every run item to `sink.send(event)`. `chat.apply(command)` carries out one command and resolves with what the page reads back. Approvals answer only when `mayApprove` says the person may. Left out, the relay never answers one. That is on top of igni's own rule: through Fleet every connection may answer, while a program on the desktop needs an approver token from igni's window (`/programs`). See igni-client's README, "Who may call what".

## Headless

`<Chat>` puts together parts that are also exported on their own:

- `useChat(transport, { fold? })`. Returns the `state` (`items`, `running`), `threads`, `threadId`, and `send`, `stop`, `retry`, `approve`, `upload`, `openThread`, `refreshThreads`, `decidePlan`.
- `reduce(state, event)`, `fromHistory(turns)`, `sent`, `answered`, `interrupted`. These are the pure reducer, adapted from the app's message reducer.
- `ConversationList`, `Composer`, `ThreadList`, `ChatItemView`, and each row (`AssistantMessage`, `ToolCard`, `ApprovalCard`, `PlanCard`, …).

## Slots

```tsx
<Chat
  transport={t}
  renderTool={{
    preview_changes: (call) => <ChangePreview json={call.result} />, // by the tool's name
  }}
  renderApproval={({ item, onDecide }) => <MyApproval item={item} onDecide={onDecide} />}
/>
```

- `renderTool` draws a tool call your own way. It gets the call: `name`, `args`, `status`, `result`, `isError`, `diffRows`. If it returns `null`, the default card is drawn.
- `renderApproval` replaces the approval card. The default steps through each waiting call, offering Allow once, Always allow, Allow similar, or Reject. It then sends every answer at once. `onDecide(decisions)` answers through the transport and marks the card answered.

## Theming

`chat.css` is the app's chat styles, scoped under `.igni-chat`. It resets nothing outside it.

- **Tokens.** Colours, fonts and radii are CSS variables set on `.igni-chat` (`--bg`, `--fg`, `--accent`, `--bg-raised`, …). Override any of them there.
- **Light and dark.** Dark by default. For light, set `data-theme="light"` on `.igni-chat` or any ancestor, or pass `<Chat theme="light">`.
- **Code highlighting.** This takes a highlight.js theme, which the host imports.

## Visualize (React 19)

Visualize cards (charts, tables, cards that igni's visualizer draws) are in their own entry. That is because `@json-render/react` needs React 19:

```bash
npm install @json-render/core @json-render/react zod partial-json
```

```tsx
import { foldVisualizeEvent, VisualizationCard } from "@ignite-ember/chat-react/visualize";
import "@ignite-ember/chat-react/visualize.css";

<Chat
  transport={t}
  fold={foldVisualizeEvent}
  renderVisualization={(item) => <VisualizationCard item={item} />}
/>;
```

Its component catalog is the app's, byte for byte, because the catalog is what igni's visualizer agent is told it may draw. A test pins the copy to the app's file.

## Not included

- **Edit before approve.** igni's approval wire format carries a decision, not changed arguments, so a call can only be allowed or rejected.
- **Modal dialogs.** Approvals are an in-stream card here, and none of the app's dialogs are copied.
- **Report export, and the app's file viewer.** A tool slot is where a host draws its own preview.
- **The app's shell.** Slash commands, mentions, permission modes, workflow chips, sub-agent activity groups and the window model are not part of this package.

## License

Apache-2.0
