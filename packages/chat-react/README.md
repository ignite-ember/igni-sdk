# `@ignite-ember/chat-react`

**Full documentation:** [igni.sh/docs/sdk/chat-react](https://igni.sh/docs/sdk/chat-react) — guides and the complete API reference, a page per topic.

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
  newThread?(): Promise<{ session_id?: string } | void>; // "New conversation"; the relay's { type: "new_thread" }
  decidePlan?(runId: string, decision: "approve" | "dismiss"): Promise<void>;
  getMode?(): Promise<ModeState>; // the permission mode; without it there is no switcher
  setMode?(mode: string): Promise<ModeState>; // rejects with igni's reason when the policy refuses
  onMode?(onState: (state: ModeState) => void): () => void; // changes made elsewhere
}
```

- **Events in.** These are igni's `ServerEvent` shapes from `@ignite-ember/igni-client`, as JSON: `content_delta`, `tool_started` / `tool_completed` / `tool_error`, `run_started` / `run_completed` / `run_error`, `run_paused`, `requirement_details` / `requirement_resolved`, `info` / `error`, and `push_notification` (plans, todos, Visualize). The relay adds one of its own, `run_stopped`, for a run that ends without a last word, as a cancelled one does. Any other type is ignored. `events.ts` writes them out so the browser needs no Node package, and a type test keeps them assignable from igni-client's own types.
- **Commands out.** Each one is a promise. A rejected `send` shows its message in the conversation. The relay in igni-client takes these commands as JSON (`RelayCommand`) and carries them out on the session.

`relay(session, sink, { sessions, mayApprove, mayChangeMode })` forwards every run item to `sink.send(event)`. `chat.apply(command)` carries out one command and resolves with what the page reads back. Approvals answer only when `mayApprove` says the person may. Left out, the relay never answers one. That is on top of igni's own rule: through Fleet every connection may answer, while a program on the desktop needs an approver token from igni's window (`/programs`). See igni-client's README, "Who may call what".

## Headless

`<Chat>` puts together parts that are also exported on their own:

- `useChatFeatures()`. The parts the nearest `<Chat features>` turned on, for a host's own rows.
- `useChat(transport, { fold? })`. Returns the `state` (`items`, `running`), `threads`, `threadId`, and `send`, `stop`, `retry`, `approve`, `upload`, `openThread`, `newThread`, `refreshThreads`, `decidePlan`.
- `reduce(state, event)`, `fromHistory(turns)`, `sent`, `answered`, `interrupted`. These are the pure reducer, adapted from the app's message reducer.
- `ConversationList`, `Composer`, `ThreadList`, `ChatItemView`, and each row (`AssistantMessage`, `ToolCard`, `ApprovalCard`, `PlanCard`, …).

## Slots

A host draws parts of the conversation its own way: a tool's result by the tool's name, and the approval card.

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

## The home page

While the conversation is empty, `<Chat>` shows the host's own page. `home` is any React node, or a function handed `send` to start the conversation from it. `suggestions` are prompts offered under it; a click sends one. A heading sits over the page when `greeting` is given, or when there are `suggestions` and no `home` ("How can I help?" by default); `intro` adds a line under it and `mark` (such as the host's logo) goes over it. Starting the conversation from the home page moves focus to the composer.

```tsx
<Chat
  transport={t}
  home={({ send }) => (
    <div>
      <h2>Ask about your assessments</h2>
      <button onClick={() => send("What is overdue this week?")}>What is overdue?</button>
    </div>
  )}
  suggestions={["Summarise the open findings", "Which vendors are high risk?"]}
/>
```

## As a site widget

`<ChatLauncher>` puts the chat in a corner of the host's site: a round button that opens a small panel above it, a full-screen sheet on a phone. The panel holds an ordinary `<Chat>` (every prop, in `chat`), compact until the panel is wide enough for the full form.

```tsx
import { ChatLauncher } from "@ignite-ember/chat-react";
import "@ignite-ember/chat-react/chat.css";

<ChatLauncher
  chat={{ transport: t, suggestions: ["Which controls are open?"], tokens: { accent: "#0a66ff" } }}
  title="Ask Isora"
  subtitle="Your compliance assistant"
  unread={hasUnseenReply}
/>;
```

- **The panel.** 400 × 640 by default (`width`, `height`), never larger than the window. `position` is `bottom-right` or `bottom-left`, `offset` its distance from the edges.
- **Making it larger.** The person drags the panel's top, its free side or the corner between them to any size from 340 × 400 up to the window, or focuses the corner and uses the arrow keys. The size is kept in their browser; a double click on an edge gives back the host's `width` and `height`. A button in the header fills the window, less `offset`, and back. From 640px of width the chat and the views take their wide forms. `resizable={false}` leaves both out.
- **Open and shut.** Minimise (−), the launcher, or Escape hides the panel and keeps the conversation and its scroll position. Escape works with the focus anywhere in the widget or nowhere; it closes the innermost thing first (an open thread drawer, then the panel), and leaves alone an Escape that stopped a run or ends an IME composition. × calls `onClose`, shuts the panel the same way, and clears the conversation on screen once it has shut. The launcher keeps its own state (`defaultOpen`), or the host does (`open` with `onOpenChange`). Opening moves focus to the composer; shutting gives it back to the launcher, unless the focus had moved elsewhere on the page.
- **On a phone.** Below 480px the panel is a full-screen sheet: the launcher hides under it, the page behind does not scroll, Tab stays inside it, and it respects the screen's safe areas.
- **The look.** `chat.theme` and `chat.tokens` dress the button and the panel too; the button is the accent. `launcherIcon` replaces its speech bubble; `launcherLabel` and `closeLabel` are its accessible names while shut and open ("Open chat", "Hide chat"; an unread reply adds ", new messages"). `avatar` sits before the title, and over the home page's greeting unless `chat.mark` is given (igni's mark by default).

- **More views, from a ⋯ menu.** `tabs` adds the host's own views beside the chat. A ⋯ button in the header, beside minimise and close, opens a small menu of them (the chat first, `chatTabLabel`, "Chat" by default; the current one checked). Picking one swaps the panel: the header then shows the view's name, with the panel's title under it and a chevron back to the chat on the left, and the thread-drawer toggle shows only on the chat. The menu is an ARIA menu of `menuitemradio`s: Enter or Space (or an arrow) opens it, the arrows, Home and End move, Escape closes it alone and gives the focus back to ⋯, and a press outside closes it. A view may have an `icon`. A file, run or task opened in one of the screens below takes over the header: its name, the view's title under it, and a chevron back to the list. Each view mounts on first visit and keeps its state; `defaultTab` picks the first one and `onTabChange` reports each change. Without `tabs` there is no ⋯ and the panel is the chat alone.

```tsx
<ChatLauncher
  chat={{ transport: chat }}
  tabs={[
    { id: "workflows", label: "Workflows", icon: <WorkflowIcon />, content: <Workflows transport={workflows} /> },
    { id: "schedules", label: "Schedules", icon: <ScheduleIcon />, content: <Schedules transport={schedules} /> },
    { id: "files", label: "Files", icon: <FolderIcon />, content: <Files transport={files} /> },
    { id: "terminal", label: "Terminal", icon: <TerminalIcon />, content: <Terminal transport={terminal} /> },
  ]}
/>;
```

**Narrow places.** `<Chat>` takes a compact form below 640px of its own width (`layout="auto"`, the default), or always with `layout="compact"`: the thread list moves into a drawer (it takes the focus, Escape closes it, and what it covers is inert while it is open) opened from a button on a bar above the conversation (in `<ChatLauncher>`, in the panel's header; a host with its own header provides an element of it in `ChatBarContext`), the margins narrow, and wide tables and code scroll inside their own box. `layout="full"` keeps the wide form.

## Turning parts off

Every part is on by default. `features` turns parts off:

```tsx
<Chat transport={t} features={{ attachments: false, thinking: false, retry: false }} />
```

| Switch | What it hides |
|---|---|
| `threads` | The thread list (shown only when the transport lists threads), read again when a run ends, with "New conversation" when the transport has `newThread`. |
| `attachments` | The composer's attach button. |
| `thinking` | The model's thinking blocks. |
| `toolCards` | The default card of each tool call. A `renderTool` drawing still shows. |
| `copy` | The copy button on code blocks. |
| `retry` | Retry on a reply whose run was cut off. |
| `stop` | Stop while a run is going, the button and Esc. |
| `plans` | Submitted plans, with their approve and dismiss. |
| `highlight` | Syntax highlighting in code blocks. |
| `modeSwitch` | The permission mode switcher (shown only when the transport reads modes). |

The composer takes the host's own controls on either side of the text: `composerStart` (after the attach button) and `composerEnd` (before Send). A host laying out the parts itself wraps them in `<ChatFeaturesContext.Provider value={chatFeatures({...})}>`.

## The permission mode

With `getMode` on the transport, a chip under the composer shows the thread's permission mode and changes it from a small menu. It offers **Ask** (`default`) and **Strict** (`dontAsk`) unless the host lists more in `allowedModes`: **Auto** (`bypassPermissions`), **Plan** (`plan`) or **Accept edits** (`acceptEdits`). Unchecked is never offered. igni's policy decides which of those can be picked, and is never loosened: a mode the host offers but the policy refuses is listed as "Not available here". The words never name an organisation, since the people using a host's app are not igni's members.

```tsx
<Chat
  transport={t}
  allowedModes={["default", "bypassPermissions", "dontAsk"]} // offer Auto too
  defaultMode="dontAsk" // set once when a thread opens, if igni allows it
  labels={{ modeLocked: "Not on your plan", modeRefused: (mode, reason) => `Could not switch: ${reason}` }}
/>
```

- `defaultMode` is set once per thread, when the host offers it and igni allows it. A mode the person picks afterwards is kept.
- `mode` and `onModeChange` let the host hold the mode: the chip shows `mode`, a pick calls `onModeChange`, and igni is asked to follow each new `mode` (once; a refusal is said, not retried).
- A refused change is said under the chip as "Auto is not available here." igni's own reason (which may name its organisation) is shown only when the host's `labels.modeRefused` function uses it.
- The mode is read again on igni's `permission_mode_changed` push and on the transport's `onMode`.
- `<ChatLauncher chat={{ ... }}>` passes all of these through. The schedules screen's form takes `allowedModes` too, for a task's Approvals (Ask or Strict; Auto is never offered to a program).

On the backend, `relay` answers `{ type: "get_mode" }` and `{ type: "set_mode", mode }`; it switches the mode only when `mayChangeMode(mode)` says the person may, and says a `ModeRefused` from igni as a refusal.

## Theming

`chat.css` is the app's chat styles, scoped under `.igni-chat`. It resets nothing outside it.

- **Tokens.** The theme is the `--igni-chat-*` custom properties below. Set them in the host's CSS, on `.igni-chat` or any ancestor, or pass `<Chat tokens={{ accent: "#0a66ff", font: "Inter, sans-serif" }}>`. A token left out keeps igni's value for the theme in use, light or dark. Other variables in `chat.css` are internal and may change.
- **Light and dark.** Dark by default. For light, set `data-theme="light"` on `.igni-chat` or any ancestor, or pass `<Chat theme="light">`. Tokens set by the host win in both.
- **Code highlighting.** In the conversation this takes a highlight.js theme, which the host imports. The files screen has its own colours, from the tokens.

| Token | `tokens` key | What it colours or sets |
|---|---|---|
| `--igni-chat-accent` | `accent` | Buttons, links, the focus ring and the accents. |
| `--igni-chat-accent-hover` | `accentHover` | The accent under the pointer. |
| `--igni-chat-bg` | `bg` | The page behind the conversation. |
| `--igni-chat-surface` | `surface` | Cards and the composer. |
| `--igni-chat-raised` | `raised` | Hovers, menus, the person's own messages. |
| `--igni-chat-inset` | `inset` | Code blocks and wells. |
| `--igni-chat-text` | `text` | Body text. |
| `--igni-chat-muted` | `muted` | Labels, timestamps, placeholders. |
| `--igni-chat-faint` | `faint` | Hints and disabled states. |
| `--igni-chat-border` | `border` | Lines and outlines. |
| `--igni-chat-primary` | `primary` | The main buttons, such as Allow once (igni's is the text colour), and the composer's round Send and Stop (the accent unless set). |
| `--igni-chat-on-primary` | `onPrimary` | Text and icons on a main button. |
| `--igni-chat-success` | `success` | Done and allowed. |
| `--igni-chat-danger` | `danger` | Errors and refusals. |
| `--igni-chat-warning` | `warning` | Warnings, and waiting on someone. |
| `--igni-chat-font` | `font` | The interface font. |
| `--igni-chat-font-mono` | `fontMono` | Code and tool arguments. |
| `--igni-chat-radius` | `radius` | The corners of cards and the composer; smaller corners scale with it. |
| `--igni-chat-density` | `density` | Spacing, as a multiplier: `1` is igni's. |

## Workflows, schedules and files

Four more screens from igni's app, each in its own entry and each over its own transport, which the host's backend implements by calling igni's RPCs (with `@ignite-ember/igni-client`). The files and the terminal go through `relay`, as the chat does; workflows and schedules through igni-client's own calls (`session.workflows`, `session.scheduler`, `session.secret_names()`). A working backend for all four is `tests/e2e-real/host.ts` in this repository, and the page's transports over it `tests/e2e-real/page/transports.ts`. They share the chat's theme tokens, light and dark. They are drawn first for a corner panel or a phone (a view of `<ChatLauncher tabs>`, about 400 × 640): below 640px of their own width (or with `layout="compact"`) they are one column, a list, then its detail with Back and its own name in the header, fields full width and tap targets at least 36px; wider, list and detail sit side by side. Load `screens.css` after `chat.css`.

```tsx
import { Workflows } from "@ignite-ember/chat-react/workflows";
import { Schedules } from "@ignite-ember/chat-react/schedules";
import { Files } from "@ignite-ember/chat-react/files";
import { Terminal } from "@ignite-ember/chat-react/terminal";
import "@ignite-ember/chat-react/chat.css";
import "@ignite-ember/chat-react/screens.css";
import "@ignite-ember/chat-react/terminal.css"; // for the terminal only

<Workflows transport={workflows} tokens={{ accent: "#0a66ff" }} />;
<Schedules transport={schedules} workflows={["nightly-review"]} />;
<Files transport={files} readOnly />;
<Terminal transport={terminal} />;
```

- **`<Workflows>`** lists the workflows a session can run and its runs, starts one with a JSON input, follows a run live (phases, agent calls, log, result) from `get_workflow_run` and the `workflow_event` pushes after its `last_seq`, cancels it, and retries an ended one (`retry_workflow_run`, igni-core 1.0.30 and later). A workflow's approval questions are answered in place with the chat's `ApprovalCard` when the transport has `subscribeApprovals` and `approve`.
- **`<Schedules>`** lists scheduled tasks under tabs in the header (Active, All, Done, Failed, Cancelled, with counts; `ScreenTabs`, igni's portal tabs, an ARIA tablist) and a search, shows a task's runs, and makes, changes, deletes, runs now and cancels tasks. A task runs a prompt or starts a workflow, on words igni reads (`daily at 9am`) or a cron expression, in a time zone, with retries. The time zone is picked from every IANA zone the browser knows, with its UTC offset, typed to filter (`TimeZonePicker`), starting at the browser's own. The form offers Ask and Strict only: Auto is the person's to set, in igni's own window. Create, update and delete need igni-core 1.0.30 or later.
- **`<Files>`** is igni's file viewer. See [The files](#the-files).
- **`<Terminal>`** is igni's terminal. See [The terminal](#the-terminal).

A screen's actions sit in its header row beside the title (New as a button, Refresh as an icon), never on a row of their own; in the files, Refresh and Upload sit beside the folder they act on; inside `<ChatLauncher tabs>` they move into the panel's header, through `ScreenActionsContext`, which a host with its own header can provide too.

**Motion.** The screens and the widget move as igni's app does: the ⋯ menu pops in, a view slides in (forward into a view, back to the chat) with its title fading anew, the tab fill slides and counts pop, rows rise in, a running status pulses, a run's progress fills, compact detail slides in from the right and the list back from the left, the workflow fields of a task open with their height, lists shimmer while loading, a preview fades in and an upload shows a running bar. Transform and opacity, 120–180ms, approvals arriving docked at the bottom so nothing above them moves; under `prefers-reduced-motion` every animation and transition stops.

Each transport method names the RPC it stands for; a method marked optional can be left out, and the screen then offers nothing for it.

## The files

`<Files>` shows the project's files and changes none of them. It has a navigator by folder with the way back up over it, a search over every path, and a tab for each open file. Hidden files come last.

- **What it shows.** Code with highlighting and line numbers. Markdown rendered, with links that open the project's own files and headings, or as written (Source). Images, with zoom. PDFs, where the browser has a viewer. Any other file gets a card with Download.
- **What it remembers.** Each tab keeps its place in the file. Word wrap, and the side the navigator is on, are kept in the browser's `localStorage` (`igni-chat-react:files`).
- **What it follows.** The list changes by itself when a file comes, goes or moves. A change inside an open file shows on Refresh.
- **Upload,** by the button or by dropping files on the screen, hands them to the session (`upload_attachment`), not into the project: they are not in the list, and the note after an upload says so. `readOnly` hides it.
- **Parts and words.** `features={{ tabs, search, download, upload, refresh, options }}` turns parts off, and `labels` replaces any text.
- **Keys,** with the focus in the screen: ⌘P or Ctrl+P searches, ⇧⌘Y or Ctrl+Shift+Y shows or hides the navigator. In the list the arrows, Home and End move, Enter opens, and Backspace goes up a folder.

igni sends at most 256 KB of a text file and 10 MB of any other, and the list stops at 4,000 files and says so.

## The terminal

`<Terminal>` is a real terminal (xterm.js) on a login shell in the project's folder, on igni's side. A tab is a shell, up to 8 in a conversation; a narrow screen shows the tabs from the second shell on.

```bash
npm install @xterm/xterm @xterm/addon-fit @xterm/addon-web-links
```

- **Shells belong to the conversation and outlive the page.** After a reload or a dropped connection the screen attaches to the same shells and draws what they printed. Another conversation has its own. Closing a tab ends its shell.
- **Who the shell runs as.** In a Fleet VM (0.2.0 and later) it is `igni-agent`, an unprivileged account; on older Fleet images it is root. Anywhere else it is whoever started igni.
- **Keyboard and touch.** Escape, then Tab, leaves the terminal, and a hint says so. A phone or a tablet gets a row with the keys its on-screen keyboard lacks: Esc, Tab, Ctrl (held for the next key), Ctrl C, the arrows and Paste. A computer never shows it, and `features={{ keys: false }}` leaves it out everywhere. `features={{ tabs: false }}` keeps to one shell. `screenReader` reads the output aloud. The terminal takes the focus only when the person acts, or with `autoFocus`.
- **Colours** come from the theme tokens, light and dark, kept readable against the background. `labels` replaces any text.

Keep `transport` the same object between renders: a new one starts the screen over.

## Opening the terminal and the files

igni decides whether they are open, not the page. In a cloud VM the VM's profile on igni server has a switch for the terminal and one for files. igni enforces both on every call (igni 1.0.31 and later), and a change reaches an open page within the time igni takes to read its policy again (5 minutes at most by default). An app gets the terminal only from a profile assigned to that app.

A screen that is closed says "Not available here", opens by itself when the profile allows it, and never names an organisation. To leave a closed screen out of the host's own menu, ask `transport.access()`.

Outside a cloud VM the relay opens neither until the host's `mayUseTerminal` and `mayReadFiles` answer `true`. They can also say no to one person in a cloud VM. The relay asks them for each command, so a terminal already on screen goes on printing after the answer changes: call `chat.close()` to end that.

### Their transports

Every method is one of the relay's commands, and `subscribe` is the chat's own:

| Transport method | Relay command |
|---|---|
| `access()` | `get_workspace_access` |
| `list()`, `readText(path)`, `readBytes(path)` | `list_files`, `read_file`, `read_file_bytes` |
| `upload(file)` | `upload` |
| `open(cols, rows)`, `list()`, `attach(id)` | `terminal_open`, `terminal_list`, `terminal_attach` |
| `input(id, data)`, `resize(id, cols, rows)`, `close(id)` | `terminal_input`, `terminal_resize`, `terminal_close` |

Three things a host's transport has to do:

- **Pass every event on.** Besides igni's pushes (`terminal_output`, `terminal_exited`, `files_changed`, `workspace_access_changed`) the relay sends `workspace_connection` when its way to igni breaks or returns, and `workspace_entered` when the page's conversation changed.
- **Say when the page's own stream broke.** Send `{ type: "workspace_connection", connected: false }` when it drops and `connected: true` when it is back. What a shell printed in between never arrived, and the screen attaches again on that word.
- **Keep the error's code.** Reject with `error.code` set to the relay's (`RelayRefused.code`). `not_found` tells the terminal that a shell is gone, not out of reach.

[`examples/chat-embed`](../../examples/chat-embed) has all three.

A page with a Content Security Policy needs `frame-src blob:` for PDFs and `img-src data:` for images. A Markdown file may also name images on other sites, which load as they do in igni's app unless `img-src` refuses them.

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

Parts of igni's app this package leaves out, and why.

- **Modal dialogs.** Approvals are an in-stream card here, and none of the app's dialogs are copied.
- **Changing files.** The files screen reads, as igni's own does.
- **Report export.** A tool slot is where a host draws its own preview.
- **The app's shell.** Slash commands, mentions, workflow chips in the composer, sub-agent activity groups and the window model are not part of this package.

## License

Apache-2.0
