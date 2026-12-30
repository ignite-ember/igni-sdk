# Changelog

igni's SDKs are released in lockstep under one version
(`docs/PUBLISHING_THE_SDKS.md`). This file records the notable changes per
release; the automated release also writes a one-paragraph GitHub Release and a
run summary. Releases before 0.2.2 predate this file.

## Unreleased

## 0.13.0 — 2026-12-30

A minor release: a person's spaces in `igni-client`, the fields an ask gained, and igni mobile's phone controls as a package of their own.

### `@ignite-ember/ui-phone` (new)

- igni mobile's iOS controls for an extension's page on a phone: screen, stack, grouped list and rows, search field, segmented control, switch and tile, with their stylesheet. Nothing applies until a page opts in with `data-ui="phone"`.

### `@ignite-ember/extension-bridge`

- **`surface`** says what frames the page: `"phone"` in igni mobile, `"desktop"` everywhere else.

### `igni-client` (Python and TypeScript)

- **A person's spaces:** `CloudIgni.spaces()` lists the cloud machines a person keeps, their default one first, and `CloudIgni.space(id, auth=person)` is the `Fleet` that connects to one. `Fleet` and `Fleet.from_server` (`fromServer`) take `space` too. `producer`, and a `Fleet` without `space`, stay the default space. It needs an igni server that lists `spaces` and a Fleet gateway that reads `space=<id>`; with an older igni server `spaces()` is empty.
- **In a further space**, `igni.sign_in()` signs in that space's VM, `igni.commands` targets it, and `igni.me()` raises `NotSupported`, since the gateway describes the default one only.
- **Testing:** `fake.add_space()`, `gateway.spaces` and `gateway.opened` in Python; `FakeIgni({ spaces })` and `fake.opened` in TypeScript.
- **An ask's new fields:** the tier from which only a signed decision allows it, and when it expires; and the space a status comes from.
- **An extension page's icon**, as igni sends it.

### Contracts

- `contracts/cloud-discovery.schema.json` describes `spaces`, optional: an igni server older than spaces leaves it out.

### Examples

- `examples/cloud-spaces`: a script that lists a person's spaces and runs a prompt in one of them, in Python and TypeScript.

## 0.12.0 — 2026-12-24

A minor release for igni-core 1.0.31 (host schema 1.19.0): a page's terminals and the project's files through chat-react and `relay`, enforced by the VM's profile; a stored task run now; and the relay and chat bugs found by driving chat-react against a real igni backend (`tests/e2e-real`, `make e2e-real`), which the fakes could not show.

Found by driving chat-react against a real igni backend (`tests/e2e-real`, `make e2e-real`), which the fakes could not show.

### `igni-client` (TypeScript)

- **`relay` passes on what a run does after an approval.** igni ends a run's stream when it pauses and the answer opens the stream the run goes on in; the relay read on before the page answered, so the tool ran but its card, its result and the reply never reached the page. A run's loop now waits at its approval until the page answers (a new prompt, a retry, a cancel or another thread lets it go). A cancel igni refuses leaves the approval answerable.
- **`relay` passes on a run answered on another client**, and a prompt sent while a run works, which igni runs next: neither is on a stream the relay opened, so the page saw nothing of them.
- **`{ type: "run_stopped" }`**, the relay's own event: igni ends a cancelled run without a last word, and the page went on showing it as running.
- **`relay` passes on igni's `requirement_resolved`**, which igni broadcasts to the session rather than sending on the run's stream: an edited approval now shows what ran and what changed, and an approval answered on another client shows answered.
- **`relay` drops the events of a run in a thread the page has left** (they went on drawing in the thread opened next).
- **`{ type: "new_thread" }`:** `relay` starts a new, empty thread for the page on a session of its own (needs `sessions`).

- **A page's terminals and the project's files through `relay`:** the commands `get_workspace_access`, `terminal_open`, `terminal_list`, `terminal_attach`, `terminal_input`, `terminal_resize`, `terminal_close`, `list_files`, `read_file` and `read_file_bytes`. A page is sent only the output of the terminals it opened or attached itself, though one connection may serve many people. In a cloud VM igni decides both by the VM's profile; `mayUseTerminal` and `mayReadFiles` narrow it per person. `workspace_connection` tells the page that the way to igni broke or returned, and `workspace_entered` that its conversation changed. **Outside a cloud VM both are off until the host answers `true` in them**, so no page gets a shell on the host's own machine by default. A page reads the project's files only: igni also serves its own data folder, credentials included, so `relay` refuses any path that is not relative to the project.
- **`RelayRefused.code`** is igni's error code. Send it to the page beside the message: the terminal screen reads from it whether to reattach.

### `igni-client` (Python and TypeScript)

- **Run a stored task now:** `session.scheduler.run(id)` (igni-core 1.0.31), with the task's own mode, workflow and secrets, and a run record in its series.
- **Terminals:** `session.terminal.open/list/attach/input/resize/close`, a person's login shells in the chat's folder.
- **What the workspace opens:** `session.workspace.access()` says whether the terminal and the project's files are open to this connection, and `workspace_access_changed` that it moved (igni-core 1.0.31).
- **Security: in a cloud VM igni refuses `session.run_shell()` and the terminal where the VM's profile has the terminal off**, and `session.files.read/read_bytes/search_code` where it has files off. An app's VM has the terminal off until an admin assigns that app a profile with it on. An app that runs `session.run_shell()` today needs such a profile after the upgrade.
- **`RpcError.code`:** the word igni sent beside its sentence (`forbidden`, `not_found`, …).

### `@ignite-ember/chat-react`

- **New conversation:** a transport with `newThread()` gets a "New conversation" button over the thread list.
- **The thread list is read again when a run ends**, so a person's first conversation, and a thread igni named, appear without a reload.
- **An approval card shows answered as soon as the answer is sent**, and waits again if the backend refuses it. Before, igni's `edit_refused` could arrive before the approve call returned and the card then said "Answered" for a run still waiting.
- **A prompt typed while a thread is opening or being made goes to that thread**, once the backend has switched; before, it could land in the thread being left. It stays on screen while the thread opens, and says it was not sent if the thread does not open; the page then goes back to the thread it was in. Threads open one at a time, in the order asked for, and a retry waits for them too.
- **`run_stopped`** ends a run as stopped.
- **An open scheduled task shows its new runs:** its runs were read once when it opened, so one that finished, or that Run now started, did not appear until the task was opened again.
- **The terminal:** `<Terminal>` from `@ignite-ember/chat-react/terminal` (with `terminal.css` and xterm.js): the conversation's shells as tabs, which outlive a reload or a dropped connection, in a page or in `<ChatLauncher tabs>`.
- **Schedules is easier to scan:** a task reads `every day` instead of `every 1 days`, its status sits at the right of its row, and `pending` is no longer coloured as a warning. The bar above a narrow `<Chat>` is as tall as a screen's header, so the two line up side by side.
- **igni's file viewer in the files screen:** open files as tabs, highlighted code, rendered Markdown with working links, image zoom, PDFs, remembered scroll, word wrap, and a list that follows the disk. `classify` now answers `"pdf"` for a PDF.
- **The corner widget can be made larger:** the person drags its top, free side or corner to any size (or uses the arrow keys on the corner), which their browser keeps, and a header button fills the window and back. The chat and the views take their wide forms once the panel is 640px wide, so a view no longer needs `layout="compact"`. `resizable={false}` leaves both out.
- **Easier to find your way in the files:** the folders above the list are a breadcrumb, the arrow keys, Home, End and Backspace work in it, hidden files come last, files can be dropped on the screen to upload them, and the note after an upload says it belongs to the session and is not in the project's list.
- **An open file, run or task names the header** of a narrow screen and of the corner panel, with Back to its list; the panel's views can have an `icon`.
- **One shape for empty, closed and failed screens,** each with what to do about it.
- **Both follow the VM's profile while they are open** and say "Not available here" when it closes them.

### Examples

- `examples/chat-embed` shows the files and the terminal beside the chat where they are open, and a page whose stream drops comes back to the same conversation.
- `examples/chat-embed`: `npx vite examples/chat-embed` serves the page; the documented command could not find its script.
- `examples/chat-embed`: the page's first commands waited for nothing and could reach the backend before it held the page's session ("This page is not connected."); the server now says `ready`, and the transport waits for it.

## 0.11.1 — 2026-12-23

No functional change. The first release of `@ignite-ember/chat-react` through npm trusted publishing; every npm package now publishes through it alone.

## 0.11.0 — 2026-12-23

A minor release for igni-core 1.0.30 (host schema 1.18.0), and the first release of `@ignite-ember/chat-react` on npmjs.

### `igni-client` (Python and TypeScript)

Needs igni-core with these RPCs (host schema 1.18.0).

- **Scheduled tasks made by a program:** `session.scheduler.create/update/delete`. A task takes `when` or a five-field `cron`, may start a `workflow` (with `workflow_args`) instead of a prompt, and `retries` (0–5) a failed run a minute later. Ask or Strict only; Auto stays the person's.
- **A workflow run tried again:** `session.workflows.retry(workflow_run_id)` runs a failed, cancelled or interrupted run from the top; the new run's `retry_of` names the old.
- **An MCP server's headers for one session:** `session.mcp.set_session_headers(server_name=, headers=)`, for the person's own token on an HTTP or SSE server.
- **The secrets a run may use** (host schema 1.17.0): `secrets` on `scheduler.create/update` and `workflows.run` names the only secrets the run's shell commands get (left out: every secret the VM holds; `[]`: none). `session.secret_names()` lists the VM's secret names, never values. Tasks, runs and workflows report the names.
- **A call changed before it is allowed:** a request with `editable` can be answered `Decision.allow_edited({...})` (`Decision.allowEdited` in TypeScript), confirm and once only. If igni refuses the edit, the loop yields `EditRefused` and the same approval waits for another answer; `relay` passes the page's `edited_args` on and says a refused edit as an `error` with the `edit_refused` code. `requirement_resolved` says `edited`, with the arguments before and after.
- **The permission mode from a program** (host schema 1.18.0): `session.mode.get()` answers the mode, the mode the session started in, the modes igni's policy allows now and who limits them (`locked_by`); `session.mode.set(mode)` switches it, and a mode the policy refuses raises `ModeRefused` with igni's reason. `relay` answers `get_mode` and `set_mode`, the latter only when `mayChangeMode` lets the person.
- **OAuth for MCP servers:** an `.mcp.json` server's `oauth` (client credentials) is igni-core's; the per-person token still goes through `set_session_headers`.

### `@ignite-ember/chat-react`

- **A home page of the host's:** `home` is shown while the conversation is empty (a function gets `send` to start it), with `suggestions` a click sends.
- **Parts a host turns off:** `features={{ attachments: false, thinking: false, … }}` hides threads, attachments, thinking, tool cards (a `renderTool` drawing still shows), copy, retry, stop, plans or highlighting. `composerStart` / `composerEnd` put the host's own controls in the composer.
- **Theme tokens:** every colour, font, corner and space reads the documented `--igni-chat-*` tokens (accent, bg, surface, raised, text, muted, faint, border, success, danger, warning, font, font-mono, radius, density), set in the host's CSS or with `<Chat tokens>`. The other variables in `chat.css` are internal.
- **On the site:** chat-react's pages and its full reference are published with the other SDKs.
- **Workflows, schedules and files screens:** `@ignite-ember/chat-react/workflows`, `/schedules` and `/files` (with `screens.css`) are igni's app screens for a host's own app, each over a transport its backend implements: start, follow, cancel and retry workflow runs and answer their approvals; list, make, change, delete, run now and cancel scheduled tasks (prompt or workflow, words or cron, retries, Ask or Strict — never Auto); browse, search, preview, download and upload workspace files, with a read-only switch. Retry and the schedule create/update/delete RPCs need igni-core 1.0.30 or later.
- **Edit a call before allowing it:** on an `editable` call the approval card offers Edit: typed fields (text, long text, number, true/false, JSON), and Allow with changes. A refusal from igni is said on the card, which waits again; an answered card says Approved with changes and what changed. A host's transport passes `edited_args` in the decision.
- **The permission mode switcher:** with the transport's `getMode`, a chip under the composer shows the mode and changes it from a small menu. It offers Ask and Strict; a host lists Auto, Plan or Accept edits in `allowedModes` to offer them, and Unchecked is never offered. A mode igni's policy refuses is listed as "Not available here" and a refused change is said inline, in words that never name an organisation (`labels.modeLocked`, `labels.modeRefused` replace them). `<Chat>` also takes `defaultMode` (set once per thread) and a host-held `mode` with `onModeChange`; `features.modeSwitch` hides it. The schedule form takes `allowedModes` for a task's Approvals (never Auto).
- **Secrets this run may use:** the schedule form and the workflow start offer All the VM's secrets, Only these or None when the host's transport has `listSecretNames`; a run's detail names the secrets it got.
- **One corner widget for all four:** `<ChatLauncher tabs>` puts the host's views beside the chat, picked from a ⋯ menu in the panel's header (an ARIA menu; arrows, Home, End, Escape); the header shows the open view's name with a chevron back to the chat. Optional: without `tabs` the panel is unchanged. The screens are drawn first for that panel and phones: one column, list then detail with Back, tap targets of 36px.
- **Tabs and actions where igni puts them:** the schedules filters are tabs in the header, in igni's portal style (`ScreenTabs`: a raised fill that slides, count pills, an ARIA tablist with the arrow keys; they wrap on a narrow screen). New and Upload sit in the header row and Refresh is an icon; in `<ChatLauncher>` a view's actions move into the panel header (`ScreenActionsContext`).
- **Motion:** igni's app's timings (120–180ms, transform and opacity) across the widget and the screens — menu, view switches, tabs, rows, status, progress, list-to-detail, collapsing fields, skeletons, previews, uploads — with no layout shift (pending approvals dock at the bottom), and all of it off under reduced motion. The chat rows' `item-in` entrance, named but never defined, now plays.
- **Time zones from a list:** a scheduled task's zone is picked from every IANA zone, with its UTC offset, typed to filter (`TimeZonePicker`).

## 0.10.0 — 2026-12-22

0.10.0 is a **minor** release: a host app can embed igni's chat window, and its backend relays a session to it. Nothing is renamed or removed; a `^0.9.x` pin does not pick it up, so move it to `^0.10.0`.

### `@ignite-ember/igni-client` (npm)

- **A session relayed to a page:** `relay(session, sink, { sessions, mayApprove })` forwards a session's events as JSON to any sink (SSE, a WebSocket) and `apply(command)` carries out what the page sends: send, retry, approve, cancel, upload, list and open threads. An approval is answered only when `mayApprove` says the person may; left out, never.

### `@ignite-ember/chat-react` (new; on npmjs after its first publish)

- **igni's chat for a host's own React app (18 or 19):** copied from igni's app — messages, thinking, tool cards, the in-stream approval card, retry, plans, markdown with code and Mermaid, a virtualized list, a composer with attachments and stop, a thread list. Headless (`ChatTransport`, the reducer, `useChat`) and a styled default (`<Chat>` with `renderTool` per tool and `renderApproval`), themed with CSS variables under `.igni-chat`. `@ignite-ember/chat-react/visualize` draws igni's visualizations and needs React 19. Not included: editing a tool call before approving it (igni's approval wire carries no changed arguments), igni's dialogs and the file viewer.

## 0.9.0 — 2026-12-21

0.9.0 is a **minor** release: a service reads every member of an organisation, a page at a time, instead of only the first 500. Nothing is renamed or removed; a `^0.8.x` pin does not pick it up, so move it to `^0.9.0`.

### `igni-service` (PyPI)

- **Every member, however many:** `host.directory.members()` takes `role=` (only the members with that role) and `after=` (the last address of the previous page), and `every_member(role=, include_former=)` reads the whole organisation 500 at a time. Before, a service could see at most 500 members. An igni server too old to page raises `DirectoryCannotPage` (an `IgniUnavailable`) instead of answering a short list. Needs igni server with directory paging; the test stand-in (`FakeDirectory`) pages too.

## 0.8.0 — 2026-12-15

0.8.0 is a **minor** release: an app, a space or a person can call a module service (Artifacts, CodeIndex) directly. Nothing is renamed or removed; a `^0.7.x` pin does not pick it up, so move it to `^0.8.0`.

### `igni-client` (PyPI) and `@ignite-ember/igni-client` (npm)

- **A token for a service:** every credential source (`Person`, `ApiKey`, `App`, `Space`) has `token_for(audience)` (`tokenFor` in TypeScript). It exchanges the source's token for one whose audience is the service's URL (RFC 8693 token exchange on igni server), cached and renewed early like the source's own token. It raises `AuthError` when the organisation has not approved the service.

### `igni-service` (PyPI)

- **The organisation's apps:** `host.directory.apps()` and `Directory.apps()` list the organisation's apps as `DirectoryApp` (`app_id`, `name`, `enabled`), so a service can offer an app wherever it offers a colleague. The test stand-in (`FakeDirectory.add_app`, `FakeIgni.app()`) lists them too.

## 0.7.0 — 2026-12-14

0.7.0 is a **minor** release for igni-core 1.0.29 (host schema 1.15.0). An extension can ask the model in use for text: `host.models.complete(prompt)` returns the model's whole answer, with no tools, no session and none of igni's own instructions, and `models.completion_delta` brings the extension each piece while it is written. It needs the `models.complete` permission. The call waits as long as the model takes to write (like a call that waits on the person), rather than the host's usual timeout, in Python (`Request.untimed`) and in the page bridge. Nothing is renamed or removed; an extension that does not ask for the new permission is unaffected.

## 0.6.1 — 2026-12-13

0.6.1 is a **patch** release of the extension kit. The kit's last two bordered controls are drawn as the igni app draws its own: the "…" menu button (`.kb-icon-btn`, used by `OverflowMenu`) is a round icon button with no border and a soft wash on hover, and a diagram's copy button (`.diagram-copy`) is a soft fill with no border, tinted red when the clipboard refuses. Nothing is renamed or removed; a `^0.6.0` pin picks it up.

## 0.6.0 — 2026-12-13

0.6.0 pairs with igni-core 1.0.28 and the igni app 1.0.28. It is a **minor** release: the extension kit (`@ignite-ember/ui-css`, drawn by `@ignite-ember/ui-react`) now looks like the igni app's own pages. No class, token, component or prop is renamed or removed, and no API changes, but every extension that uses the kit looks different after the upgrade — so a `^0.5.x` pin does not pick it up; move the pin to `^0.6.0`.

### `@ignite-ember/ui-css` (npm), drawn by `@ignite-ember/ui-react`

- **Buttons** are the app's: the primary button is the inverse of the page (light on dark, dark on light) instead of the orange gradient, because orange in igni means "on, live or waiting on you", never "click me". Secondary buttons are a soft fill with no border; danger and warning are coloured text that fills on hover; quiet buttons are bare until hovered. 32 px tall, 28 small, 24 extra-small, the app's 10 px corner.
- **Fields** (`.panel-input`, `.ui-select`, `.ui-textarea`) are 32 px with a soft border that turns orange-text while typing, as the app's.
- **Tabs** are quiet labels with a raised fill on the selected one, not an orange underline.
- **Cards and panels** are filled surfaces with no border and the large corner; **chips** have a soft edge that brightens on hover; the **dialog** has the app's width, shadow, padding and title; the **spinner** is the app's.
- Switches and checkboxes stay orange: in the app too, orange means "on".

## 0.5.0 — 2026-12-09

0.5.0 pairs with igni-core 1.0.26, igni server 0.16.0 and Fleet 0.1.18. It is a **minor** release: it adds API — igni's new `unchecked` permission mode, where every tool call runs with no check at all. A `^0.4.x` pin does not pick it up; move the pin to `^0.5.0`. Nothing is removed and nothing an existing call does changes. The mode is closed by default: it needs the organisation's signed pack to carry `allow_unchecked` and a managed-settings file to allow it, it is entered only by the person (`/unchecked on`), and a session that cannot use it stays where it was.

### `igni-client` (PyPI) and `@ignite-ember/igni-client` (npm)

- `PermissionMode` gains `unchecked` (igni-core's new mode: every tool call runs with no check at all, only where the organisation allows it). A session's `permission_mode` and the `permission_mode_changed` event can now say `unchecked`. `TaskRunMode` and the HITL `set_permission_mode` do not take it: a scheduled task or an approval answer cannot select it.
- A call made while the socket is being opened again is no longer left waiting out its whole timeout: it is refused with the reason as soon as the connection fails for good or the client closes it, and it is given the next socket as soon as one opens — also when the socket it waited for was lost before igni said welcome. The TypeScript client waited for the whole timeout when a later socket opened, and both clients waited for it when the connection failed for good.

### `igni-extension` (PyPI) and `@ignite-ember/extension-bridge` (npm)

- The host's `permissions.mode` can read `unchecked`.

## 0.4.0 — 2026-12-08

0.4.0 pairs with igni-core 1.0.22, igni server 0.15.0 and Fleet 0.1.17. It is a **minor** release: it adds API — the capacity queue's state, an app's approvals policy, and reading a workflow run back, and holding an app's VM awake — so a `^0.3.x` pin does not pick it up; move the pin to `^0.4.0`. Nothing is removed and nothing an existing call does changes, except that `igni-service`'s `KillReason` and `NextStart` are now `str` (a word a newer Fleet adds no longer fails the list). A client on 0.3.x keeps working against the same igni: every change here is an addition, and the ones that need a newer igni say so and say what happens without it.

The capacity wave (SDK 0.4.0 with Fleet 0.1.17 and igni server 0.15.0). When Fleet has no room for a VM — an organisation, app or VM profile at its running limit, or no server with the memory — the gateway now queues the wake and says where it waits, and the client shows it instead of retrying blind. Against a gateway from before the queue nothing changes except that the client's retries are spread by jitter and wait at least any `Retry-After`. The contract's fixtures are igni-sdk's own: `contracts/fleet-queue/`, with `SHA256SUMS`, which Fleet, igni server and the igni app copy byte for byte. Sandbox approvals (customer request D-FR2) need igni-core 1.0.22 and igni server 0.15.0.

### `igni-client` (PyPI) and `@ignite-ember/igni-client` (npm)

- The client offers the gateway's `igni.queue.v1` subprotocol beside `igni.v1`, and reads its `queued` frames: `QueueState` (`reason` — `org_limit`, `profile_limit`, `app_limit` or `memory`, and a newer word kept as sent — `blocked_by`, `position`, `limit`, `running`, `priority`, `since`, `eta_s`, `max_wait_s`, `detail`; `QUEUE_REASONS` the known reasons). `IgniClient(target, on_queued=...)` is called with each new state (`onQueued` option, or `igni.onQueued(cb)`, in TypeScript) and `igni.queue_state` (`queueState`) is the latest, `None` once igni says welcome. The frames never reach `events()` or a session. Each frame gives igni's `welcome` another `WELCOME_TIMEOUT`, so a client waits as long as the organisation allows. `queue=False` (`queue: false`) stops offering the subprotocol.
- `QueueTimedOut`, an `Unavailable`, when the gateway closes the socket `1013 queue_timeout` (the organisation's `max_wait_s` passed); `state` is where the wake last stood. It is not retried by itself, also not while reconnecting.
- `Backoff` gains `jitter` (0.2): each wait is `min(most, first × 2^i)` times a random factor between `1 − jitter` and `1 + jitter`, and after a `503 busy` with `Retry-After: R` at least `R`, spread by up to `jitter` more. `Backoff.delay(attempt, retry_after, uniform=)` computes one wait. A `first` above `most` is now capped at `most` from the first wait.
- A `503 busy` from the gateway (a refused handshake, `sign_in()`, a command) raises `Unavailable` with `retry_after` (`retryAfter`) and `queue`, where the wake stood when it had queued.
- `igni.me()`: `VmState.queue` while `vm.state` is the new `queued` (`VM_STATES` adds it); a queue that does not parse is none.
- A command's output carries a `CommandQueued` (its `queue`; `stream` `queued`, empty `data` and `text`) for each `{"queued": …}` line while its VM waits, and `run.queue_state` (`queueState`) is the latest.
- `igni_client.testing`: `FakeGateway.hold_next(frames, ends=, gap=, count=)` holds connections that offer the queue with those frames before `welcome` or a `1013 queue_timeout`, and closes one that does not offer it `1013 busy, retry`; `answer_busy(path, body, retry_after=)` answers `503`; `queued_lines` for `/v1/commands`; `offered`; `fake.socket.move(queued=)`. The TypeScript test fake: `holdNext`, `answerBusy`, `requeue`, `offered`.
- README: *When the servers are busy*. `docs/CLIENT_COVERAGE.md` lists the gateway's queue surface.
- **Sandbox approvals** (customer request D-FR2). `app.approvals.get()` (`ApprovalPolicies`) reads the approvals policy an org admin set on the app, for its VM and its spaces' (`AppApprovals.approvals`: `ask`, `rules` or `sandbox`). `session.workflows.run(name, approvals="sandbox")` runs one workflow in a policy of its own, never looser than its VM's (the contract's `run_workflow` gains `approvals`; in TypeScript it comes after `args`, so `run(name, args)` keeps its meaning). The TypeScript test fake answers the app's policy (`appApprovals`).
- **A workflow run is read back, and followed from any point** (customer request D-FR1: a client that opened a session while a run was going heard every `workflow_event` after it attached and nothing before, so for the 32 minutes of an `agent()` call it could not tell which phase the run was in). From igni-core's contract: `session.workflows.get(id)` (`get_workflow_run`) — the run as far as it has gone: `name`, `args`, `state` (`running`, `cancelling`, `completed`, `failed`, `cancelled`, `interrupted`), `current_phase`, `phases`, `agent_calls` (label, agent, state, timings, previews, error), `logs`, `result`, `error`, `last_seq`; `session.workflows.runs()` (`list_workflow_runs`) — the session's runs, newest first (igni keeps a session's last 50); `session.workflows.events(id, since=0)` (`list_workflow_events`) — the run's events after a point, up to 1000 at a time, with `state`, `last_seq` and `more`. Every `WorkflowEventRecord` carries `run_seq`, its place in the run from 1 with no gaps.
- `session.workflows.follow(id, since=0)` (`follow(id, { since })` in TypeScript), written by hand on the generated namespace (`igni_client.workflows.Workflows`; `Workflows` in TypeScript): what igni kept after `since`, then the run's pushes, each event once and in order, until the run's last event, or until what was kept is read for a run igni stopped before it ended. When the socket drops and opens again (0.3.1's reconnect) or a push skips a number, it reads back what was missed. Needs igni-core 1.0.22 or later; against an older igni the three reads raise `UnknownMethod`.
- `igni_client.testing`: `FakeIgni.workflows` (`FakeWorkflows`) plays workflow runs as igni keeps them — `start()`, `emit(..., push=)`, `finish()`, `fail()`, `interrupt()` — and answers the three reads unless a test sets its own answer (a test's own `run_workflow` answer may `start()` the run); `FakeMethods.not_found(call, error)`. The TypeScript test fake: `fake.workflows`, and an answer is read as a refusal only when it is `{ error, code? }` alone.
- README: *A workflow run, from any point*.

### `igni-service` (PyPI)

- `VmKilledEvent.reason`, `oom` and `next_start` are strings kept as igni server sends them (customer issue I6): a word a newer Fleet adds no longer fails the whole of `app.vm_events.recent()`. `KILL_REASONS`, `OOM_VICTIMS` and `NEXT_STARTS` are the words known today; `KillReason` and `NextStart` are now `str`.
- **An app holds its VM awake for a window.** `app.keep_awake.hold(seconds)` asks igni server to keep the app's own Fleet VM awake until then, so a run that needs it again soon does not wait for a wake; `status()` reads the window (`KeepAwakeWindow`: `producer`, `keep_awake_until`, `seconds`; `None` when there is none) and `release()` gives it up. `hold_space(external_id, seconds)`, `space_status()` and `release_space()` do the same for one of the app's spaces, named by the id the app knows that end user by. Asking again extends the window: the later deadline is kept. A window igni server will not hold raises `KeepAwakeRefused`, with igni server's own reason in `detail`; anything else raises `IgniUnavailable`. Needs igni server 0.15.0 and Fleet 0.1.17. `igni_service.testing_keep_awake` fakes it. README: *Holding a VM awake*.

### Unchanged

- `igni-extension`, `@ignite-ember/extension-bridge`, `@ignite-ember/ui-react` and `@ignite-ember/ui-css` (version only).

## 0.3.1 — 2026-12-07

0.3.1 pairs with igni-core 1.0.21, igni server 0.14.2 and Fleet 0.1.16. Everything in it is an addition, so a `^0.3.0` pin picks it up: an app reads when its cloud VM was stopped without being saved, a run through Fleet outlives its socket's token and a dropped socket, a guardrail's refusal names its check, a withdrawn approval is an event instead of `NotAllowed`, and a call igni is not ready for is asked again. The gateway's re-authentication needs Fleet 0.1.16; against an older gateway the client still keeps a run going across the drop. Nothing is removed.

### `igni-service` (PyPI)

- `IgniApp.vm_events.recent()` reads igni server's `GET /v1/vm/events` with the app's own token: the times the app's cloud VM was stopped without being saved, newest first, last 30 days, as `VmKilledEvent` (why, when, `next_start` `snapshot` or `clean_boot`, `processes_lost`, and `summary`, the sentence the portal shows). An igni server before the route answers an empty list. `IgniPaths.VM_EVENTS` is the path.

### `igni-client` (PyPI) and `@ignite-ember/igni-client` (npm)

- `RunFailed` carries the `run_error`'s new `code` and `findings` (igni-core: a guardrail's refusal names its check). `code` is `pii_detected`, `prompt_injection` or `input_not_allowed` when a guardrail refused the prompt before any model call, and empty for every other failure, so a program tells a refusal from a provider's failure without reading the words. With `pii_detected`, `findings` are a `PIIFinding` per thing found, its `kind`, `where` and place (`start`, `end`, `line`, `column` in the person's text), never its value. The models `RunError` and `PIIFinding` carry both; against an older igni both stay empty.
- **A run through Fleet outlives the token its socket was opened with** (customer bug B1: an app's run, tool calls approved every minute, ended after ten minutes with `RunInterrupted: … dropped (1008)`, and the next approval waited for a client that was gone). A gateway that says how long the socket has (the upgrade's `X-Igni-Gateway-Expires-In`, Fleet's gateway from the release after 0.1.15) is sent a fresh token from `auth` on the open socket a minute before it would close it (`gateway_reauth`; `Connection.REAUTH_BEFORE`), and the socket goes on. A token the gateway refuses is tried again ten seconds later while there is time (`REAUTH_RETRY`); an `auth` that refuses (an app whose key was revoked) is not, and the socket closes at its token's end as before — a connection never outlives the last token igni server issued.
- **A run outlives a dropped socket.** When the socket drops (an older gateway's `1008 token_expired`, a lost line) and is opened again, a run is no longer ended with `RunInterrupted`: once the sessions are attached again the client asks igni after it (`list_session_states`). Still going, it is followed on in the same `send()` loop or `ask()`, and an approval igni asked for while the socket was down is offered then, once (the attach shows it again). Over while the socket was down, the run ends with `RunInterrupted` (`… the run ended while it was down`) instead of waiting for an end that was lost. A call in flight still ends with `RunInterrupted`, as does everything when igni moves. What igni streamed while the socket was down is not seen: igni keeps nothing for a client that was away.
- `igni_client.testing`: `FakeGateway(lifetime=, reauth=)` closes each connection `1008 token_expired` a lifetime after it opened unless a fresh token arrives on it (`reauthenticated`, `reauth_refused`); the fake shows a session's waiting approvals again on attach and answers `list_session_states`, as igni does. The TypeScript client's own test fake does the same, and now ends a run's stream at a pause and streams the resumed run under the answer's id, as igni does.
- An approval that stops waiting before its answer counts no longer ends the `send()` loop with `NotAllowed`. After `session.cancel()` and a new prompt (`force=True` included), the new run's stream could offer the cancelled run's approval; answering it was refused with "Unknown requirement" and the loop raised, while the new run went on (customer report B2). The loop now yields an `ApprovalWithdrawn` (`requirement_ids`, `reason`; `requirementIds` in TypeScript) and follows the run on: when igni refuses the answer with the new `unknown_requirement` code on its `error` (or, from an older igni, with the words "Unknown requirement:"), and when igni had already said the approval went (`requirement_resolved`: a cancel, a new message, or another client's answer), in which case nothing is sent. A pause igni has already withdrawn is not offered. Any other refusal of an answer still raises `NotAllowed`. `ask()` passes over it.
- A call igni answers with the new `not_ready` code is asked again by itself, pausing 1, 2, 4, 8 … s, for up to a minute (`Caller.NOT_READY_PATIENCE`; `Caller.notReadyPatience` in TypeScript), and only then raises `NotReady` (an `RpcError`, and in Python an `Unavailable`). igni-core answers `session.models.switch()` so on a Fleet VM whose model list has not come from igni server yet, which after a restart can take a minute; it used to refuse the model as unknown against an empty list (customer report B5).
- From igni-core's contract: `error.code` and the RPC error code `not_ready`; `requirement_resolved` is also sent for the approvals a cancel withdraws.
- `igni_client.testing`: `FakeRuns` tells every client when a cancel withdraws an approval and refuses an answer to one no longer waiting as igni does; `FakeMethods.not_ready_for(count)` answers calls `not_ready`. In TypeScript, `FakeIgni({ forgetApprovals: true })`.

### Unchanged

- `igni-extension`, `@ignite-ember/extension-bridge`, `@ignite-ember/ui-react` and `@ignite-ember/ui-css`.

## 0.3.0

0.3.0 follows igni-core 1.0.19 and igni server 0.14.0. An organisation that runs its own OpenTelemetry collector can see its extensions there: an extension's service and its process send traces and metrics (and the service its logs) to that collector and to nothing else, in the same trace as the igni turn and the igni server call around them. There is no default address: until the standard `OTEL_EXPORTER_OTLP_ENDPOINT` names a collector nothing is built and nothing is sent. Nothing is removed.

### `igni-service` (PyPI)

- A new `otel` extra (`igni-service[otel]`, and `otel-grpc` beside it for OTLP over gRPC). With it installed and `OTEL_EXPORTER_OTLP_ENDPOINT` set, `IgniService` exports a server span for every request it answers, continuing the caller's `traceparent`; a client span for every call to igni server, carrying the trace on; OpenTelemetry's HTTP request histograms; and every log line, in its trace. The resource's `service.name` is the extension's id from the bundle (else `SERVICE_NAME`) and `service.version` its version, under `OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES`. The standard per-signal variables, `OTEL_*_EXPORTER=none` and `OTEL_SDK_DISABLED` are honoured. Query strings, credential headers, JWTs, `Bearer` credentials and private keys are scrubbed from everything on its way out. `IgniService(telemetry=...)` takes a `ServiceTelemetry` of its own (`igni_service.telemetry`); `igni.telemetry` is the one in use, or `None`. A collector named without the extra installed is one warning, and nothing is exported. README: *Telemetry to your own collector*.

### `igni-extension` (PyPI)

- A new `otel` extra (`igni-extension[otel]`, and `otel-grpc`). With it in the bundle and a collector named in the process's environment, the process installs its tracer provider as the process's, so `mcp`'s own `tools/call <tool>` span continues igni's trace from the request's `_meta` (SEP-414); every request on the host's object model is a `host <op> <path>` span; every call through `ext.service` (its `anonymous` and `for_(caller)` clients, and `websocket(...)`) carries the trace on to the service; and `igni.extension.tool.duration` and `igni.extension.host.duration` time them by outcome. Nothing a tool is given or returns, no host parameter or value, and no exception's message, stack trace or status text is exported; log lines only when the organisation allows content (`IGNI_OTEL_CAPTURE_CONTENT=true`). `service.name` is the extension's id. `IgniExtension(telemetry=...)`, `ext.telemetry`, and `ext.tools.observe(observer)`, a tool observer kept for the life of the process. README: *Telemetry to the organisation's collector*.

### `igni-client` (PyPI) and `@ignite-ember/igni-client` (npm)

- From igni-core's contract: `user_message`, `command`, `hitl_response_batch` and `rpc_request` may carry `traceparent`, and igni continues that trace. It is the transport's, not a parameter: every method keeps its signature (`session.command("/help")`). The Python client fills it from the current OpenTelemetry span when `igni-client[otel]` (the API only) is installed (`igni_client.wire.TraceContext`); the TypeScript client from the provider a traced program hands `TraceContext.use(...)`. One given explicitly is kept; without a current span nothing is added. README: *Your program's trace, continued by igni*.
- A string the contract holds to a pattern is held to it in the models before anything is sent, and `igni_client.testing.sample` makes values that match.
- `status_update.telemetry` says whether igni exports to the organisation's collector.

### Unchanged

- `@ignite-ember/extension-bridge`, `@ignite-ember/ui-react` and `@ignite-ember/ui-css`.

## 0.2.6

0.2.6 follows igni-core 1.0.18 and the igni server release that keeps secrets. An app sets named secrets on each of its spaces; the space's VM gets them as environment variables in its agents' shell commands, and an extension refuses a host whose object model is another major version. Nothing is removed.

### `igni-client` (PyPI) and `@ignite-ember/igni-client` (npm)

- `app.spaces.secrets(external_id)` returns a space's `SpaceSecrets`: `set(name, value)`, `list()` (names only, since igni server never answers a value back) and `delete(name)`. A name must be an environment variable's (`A-Z`, `0-9`, `_`, not starting with a digit), and a value must not be empty; both are refused before the request is sent. Deleting a space deletes its secrets.
- A `422` from igni server is now `NotAllowed`, like the other refusals, instead of `Unavailable`.
- From igni-core's contract: the typed `files_changed` push (`FilesChangedPush`, payload `FilesChangedPayload`), sent when the chat's project gains, loses or renames a file or folder by any hand, so a window fetches the list again; `FileCompletion.directories`, the folders with no listed file in them, for an empty query; and `session.models.switch()` waits, bounded, in the cloud when it arrives before igni server's model list has loaded.

### `igni-service` (PyPI)

- `igni-service` holds `opentelemetry-api` below 1.46: 1.46.0 refuses the arguments FastAPI 0.165's telemetry passes to `get_logger`, so a service built from a fresh install failed on its first request.

### `igni-extension` (PyPI) and `@ignite-ember/extension-bridge` (npm)

- The host model is generated from igni-core's host schema 1.14.0 (was 1.13.1). The members were already there; igni-core versioned them as 1.14.0, and `SCHEMA_VERSION` says so.
- A host on another version of the object model is now checked, as igni-core's EXTENSIBILITY §8 promises. A different major fails loudly: `igni-extension`'s `connect()` and every `ext.host` call raise the new `SchemaMismatch` (and `ext.run()`'s connection logs it as an error and stops), the bridge's `connect()` rejects with the new `SchemaMismatchError`; both name the host's version, the SDK's, and which to upgrade. An older minor connects with a warning, and a `not_found` from it says which host schema the member needs. A newer minor connects with a debug line. A host that sends no version, or one that is not semver, is not checked. The bridge reads the version from a new optional `schemaVersion` in `hello`, which igni's app does not send yet.

### Unchanged

- `@ignite-ember/ui-react` and `@ignite-ember/ui-css`: their versions move for lockstep only.

## 0.2.5

0.2.5 follows igni-core 1.0.10. An app signs in with an EC P-256 key as well
as an RSA one, as igni server takes it, and the host object model gains a
chat's own workspace: the files, file tree and terminal tab a window's dock
shows for the session it shows. Nothing is removed.

### `igni-client` (PyPI) and `@ignite-ember/igni-client` (npm)

- An app signs in with an EC P-256 key as well as an RSA one: `App` reads
  the key from an unencrypted PEM or a private JWK, signs its
  `private_key_jwt` assertion with ES256 (the signature as raw `r || s`) for
  an EC P-256 key and RS256 for an RSA key, and publishes the matching JWK
  in `public_jwks()`, as igni server's verifier takes it. `key_jwk=`
  (`keyJwk`) takes a private JWK directly, whose own `kid` the assertions
  name; `app.algorithm` says which algorithm is in use. Another curve or
  kind of key is refused with an error that says why.
- `JwkSet.keys` holds `Jwk` (RSA) or the new `EcJwk`; the TypeScript `Jwk`
  type is now `RsaJwk | EcJwk`. An RSA app's JWK set is unchanged.
- The models gain `Workspace`, and `WindowModelState.workspace`. The terminal
  pushes go to every window watching the terminal: the one that opened it and
  each that reattached.
- `terminal_list` and `terminal_attach`, new in igni-core's contract, are
  igni's window's own calls, like the other terminal calls, and are not
  offered to a client.

### `igni-extension` (PyPI) and `@ignite-ember/extension-bridge` (npm)

- The host model gains a chat's workspace: `host.ui.workspace` (`Workspace`:
  `files`, `active_file`, `folder`, `terminal`), writable, and the
  `ui.workspace_changed` signal (`WorkspaceChange`). Each session has its own;
  showing another session shows its workspace.

### Unchanged

- `igni-service`, `@ignite-ember/ui-react` and `@ignite-ember/ui-css`: their
  versions move for lockstep only.

## 0.2.4

0.2.4 follows igni-core 1.0.8. The host object model says what every member
is, the clients reach a task's scheduled runs and the person's time zone, and
an extension page can sit under igni's header: igni's app now draws a page's
frame from the top of the window, so the page scrolls under the header and
fades there like the chat, and tells the page how much room to leave.
Nothing is removed.

### `igni-client` (PyPI) and `@ignite-ember/igni-client` (npm)

- The scheduled runs, and the person's time zone: `igni.scheduler.set_time_zone()`
  says which zone new scheduled tasks are read in, and
  `igni.sessions.scheduler.runs(task_id)` lists a task's runs, newest first.
- The terminal's pushes are typed: `TerminalOutputPush` and `TerminalExitedPush`.

### `igni-extension` (PyPI) and `@ignite-ember/extension-bridge` (npm)

- The host object model says what every member is: every field and every
  parameter carries its description, and the model names the schema version it
  was generated from (1.13.1).

### `@ignite-ember/extension-bridge` (npm)

- The published `layout` token group: `--inset-top`, how far down a page's
  scrolling content has to start. A guest bridge before this one drops it.
- A layout token the host stops sending is removed from the page, rather
  than kept at its last value.

### `@ignite-ember/ui-css` (npm)

- `.igni-root` pads its top by `--inset-top` (0px standalone), with
  `scroll-padding-top` to match. `.ui-inset` moves that room onto a scroller
  that fills the frame from its top, and the root stops padding.

### `@ignite-ember/ui-react` (npm)

- `Scroll` takes `inset`, which gives it `.ui-inset`.

### Unchanged

- `igni-service`: its version moves for lockstep only.

## 0.2.3

0.2.3 adds one push and one extension signal: Laya's read of whether the
person is pleased or displeased with igni. Nothing is removed or changed.
`contracts/` is igni-core's again, after its sentiment work.

### `igni-client` (PyPI) and `@ignite-ember/igni-client` (npm)

- The typed `user_sentiment` push (`UserSentimentPush`, payload
  `UserSentimentPayload`): `sentiment` (`positive` or `negative`; neutral is
  never sent), `confidence`, `session_id`, and `message_run_id` /
  `reply_run_id` — the run the judged message started and the run whose reply
  it reacts to. `aspects` (`SentimentAspects`) carries every question Laya
  answered about the message — feeling, gesture, intensity, the positive and
  negative reason, repeat, redo requested, task done — each as the chosen label
  and every label's probability (`SentimentAspect`, `LabelProbability`).

### `igni-extension` (PyPI) and `@ignite-ember/extension-bridge` (npm)

- The host model gains the `chat.sentiment` signal (`host.chat.sentiment`,
  typed `Sentiment`), with the same fields and aspects as the push.

### Unchanged

- `igni-service`, `@ignite-ember/ui-react` and `@ignite-ember/ui-css`: their
  versions move for lockstep only.

## 0.2.2

Besides fixes, 0.2.2 adds a package, new calls and new host-model members, and
changes one behaviour of `igni-client`'s `ask()` — marked **Behaviour change**
below. `contracts/` is igni-core's again, after its approval-cancel change and
its session-state work.

### `igni-client` (PyPI)

- **Behaviour change:** when igni answers a prompt with an error and starts no
  run, `ask()` raises `RunFailed` with igni's own words, where it used to return
  an empty `Reply`. A prompt blocked by a hook or the group policy now raises
  too: igni's error carries no code, so it looks the same as a refused one.
- `igni.sessions.states()` lists the chats that are running, waiting on the
  person, or unread. Each `SessionState` carries `state` (`running`, `waiting`
  or `idle`), `waiting_approvals`, `unread` and `last_message_at`; session list
  rows carry `unread` and `last_message_at` too. `igni.sessions.mark_seen()`
  marks a chat seen. It is a followed call that yields the typed
  `session_states_changed` push (`SessionStatesChangedPush`).
- `session.files.read_bytes()` reads a file's raw bytes (base64, up to 10 MiB)
  to preview an image or a PDF. `session.history.search_all()` finds text across
  every session in the project.
- Fleet discovery and signing in, the client's part of the desktop's Local /
  Cloud switch. `discover()` asks igni server for a person's cloud igni, and
  falls back to `igni_gateway` when the server is older. `Fleet.from_server()`
  connects to it, and refuses a plain-http gateway unless `allow_http` is set.
  The release also adds `set_events_owner()`, `sign_in()`, `Me.vm` (the VM's
  state, read without waking it) and `GroupIsLocalOnly`, raised on the
  gateway's 1008 `group_local_only` and on igni server's 403s. On 1008
  `token_expired` the client reconnects with a fresh token.
- A refused Fleet VM credential says how to recover. `ask()` raises
  `SignInRequired` (a person) or `ReissueRequired` (an app) when a run fails
  while igni's `vm_credential` push stands, naming the gateway and the recovery.
  Both are `CredentialRefused`, an `AuthError` and a `RunFailed` at once, so
  code catching `RunFailed` still catches them. The last push is kept as
  `igni.vm_credential`. The client never signs in by itself.
- Fixed: `async with session.cancel()` straight after `sessions.open()` on a
  session paused on an approval took the attach's leftover `stream_end` as its
  own, and ended before the cancel's frames arrived. A cancel now ends only on
  the `stream_end` of the stream its `info` arrived on.
- `igni_client.testing`: `FakeServer`; `FakeIgni.set_mode` and the matching
  `FakeGateway` additions. The fake keeps and replays the `vm_credential` push,
  and drops a paused turn's approvals on cancel, as igni does.
- The docs say who may end a run paused on an approval: igni's window or an
  approver. A program without an approver token gets `AccessRefused` from
  `cancel()`.

### `@ignite-ember/igni-client` (npm) — new

- The TypeScript twin of the PyPI `igni-client` joins the published SDK: a
  Node 20+ backend driving an igni locally or a producer's in Fleet through the
  gateway. Its calls are generated from the same RPC contract as the Python
  client's, and a parity test holds the two to the same methods. It was `0.1.0`
  in this repository and never published; it is built, version-checked and
  published with the other npm packages from this version on, and carries the
  session-state calls above.
- It is a new package on npmjs. Its first publish needs a token or a publish by
  hand; only after that can npmjs trust the release workflow for it (see
  `docs/PUBLISHING_THE_SDKS.md`).
- igni-client's README and reference show TypeScript beside Python everywhere:
  a TypeScript twin of every example, each type-checked and most run against
  the TypeScript `FakeIgni`, plus each method's TypeScript signature and each
  error's TypeScript declaration. Where TypeScript's single parent class drops
  one of Python's, the reference says so: `CredentialRefused` is not an
  `AuthError`, and `AccessRefused` is not a `NotAllowed`.

### `igni-extension` (PyPI) and `@ignite-ember/extension-bridge` (npm)

- The host model gains `host.sessions.states`, `host.sessions.mark_seen()` and
  the `sessions.states_changed` signal; `host.workspace.read_bytes()` (typed
  `FileBytes`); and `host.chat.search_all()`.
- The host model's docs say an extension needs `chat.approvals` to cancel or
  post into a session that is waiting on an approval.

### `@ignite-ember/ui-react`

- Fixed: a `Monogram`'s white letters read on every hue. The background is
  `hsl(hue 42% 32%)`, not 42% lightness; the worst hue is now 4.9:1 against
  white, over the 4.5:1 WCAG AA asks of text that small. At 42%, yellows and
  greens were 3.0–3.6:1.

### Unchanged

- `igni-service` and `@ignite-ember/ui-css`: their versions move for lockstep
  only.
