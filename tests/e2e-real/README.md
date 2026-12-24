# chat-react against a real igni

An opt-in end-to-end test: chat-react's components in Chromium, a host backend
that relays them with igni-client's `relay`, and **igni's real backend**. Not in
CI (it needs an igni-core checkout and takes a few minutes); run it before a
release that touches chat-react or the relay.

```
Chromium ── page/ (vite: <Chat>, <ChatLauncher> with Workflows, Schedules, Files, Terminal)
   │ SSE events, POST commands
host.ts ── igni-client (relay for the chat, the terminal and the files; its own calls for the other screens)
   │ igni's socket, found through the project's lockfile
backend.py ── igni-core's BackendApp, in a scratch project and HOME
   │ in the VM stacks only: the signed policy, polled every second
policy.py ── igni server in miniature, which signs what the VM's profile opens
```

Two runners share `harness.mjs`:

- **`run.mjs`**: the chat, workflows and schedules, with igni on a person's own machine.
- **`workspace.mjs`**: the terminal and the files, with igni as in a cloud VM. It runs three
  stacks in turn: a person's VM, an app's VM, and a person's own machine behind a host that
  opened nothing. `fixtures.mjs` fills the project with a document, code, an image and a PDF.

Only three things stand in for the world outside one machine, all in
`backend.py`: the language model is a script, the named secrets a VM would
fetch from the portal are seeded, and the modes an app's users may pick (the
app's signed policy pack) are given as Ask, Strict and Plan. The project folder
is trusted with `igni trust`, as a person would.

In a VM stack `backend.py` also tells igni that nobody sits at its machine, and `policy.py`
signs packs with igni-core's own test helper. igni fetches, verifies and applies them with its
real code. Assigning a profile to a group, an app or nobody is igni server's work, and tested
there; here the signed values are what changes.

## Run

```sh
cd tests/e2e-real && npm install          # Playwright and tsx, once
make npm-build                            # from the repo root: igni-client's dist
IGNI_CORE_DIR=~/code/igni-core make e2e-real   # or: npm test, or one runner: node workspace.mjs
```

`IGNI_CORE_DIR` is an igni-core checkout with `uv sync` done. Playwright 1.60's
Chromium must be installed (`npx playwright install chromium`).

Each scenario prints PASS, FAIL (with why) or SKIP; screenshots go to `shots/`
(`E2E_SHOTS=`), one per step and one per page on a failure. Exit code 1 means a
scenario failed.

| Variable | Effect |
|---|---|
| `E2E_VIDEO=<dir>` | Record each page (with a visible cursor) |
| `E2E_SLOWMO=<ms>` | Slow every action, for a recording |
| `E2E_QUICK=1` | Skip the minute the scheduler takes to fire a task (recordings only) |
| `E2E_KEEP=1` | Keep the scratch project and HOME |
| `E2E_REUSE=1` + `E2E_PROJECT=` | Drive a stack already running (develop against one backend) |
| `HOST_OPENS=files,terminal` (for `host.ts`) | What the host opens outside a cloud VM; left out, igni alone decides |
| `HOST_DEBUG=1` (for `host.ts`) | Log every event and command the host passes |

## What it covers

- a prompt streams; a real tool call asks for approval; Allow once runs it and its card shows; Reject refuses it;
- Allow with changes runs the edited call and the card says what changed; an edit a project rule refuses keeps the card waiting, with igni's reason;
- the mode chip reads igni's mode, switches Ask and Strict, and shows Auto as not available when the app's policy closes it (igni refuses it too);
- threads are listed (and read again when a run ends), opened with their history, and a new one is started;
- Stop ends a run while it goes and Retry runs it again; an attachment is stored and named in the prompt;
- the secrets picker lists igni's secret names, a scheduled task made in the Schedules view keeps only the one picked, and the scheduler's run gets only that one;
- the Workflows view starts a real workflow, shows its phases and agents live, answers an approval inside it, and retries a failed run;
- the Files view lists the workspace and previews a file; no page errors.

`workspace.mjs`:

- a terminal runs commands and full-screen programs, follows the window's size, keeps a shell per tab, comes back to the same shell after a dropped connection, starts a new one after `exit`, and can be left by keyboard;
- the files: rendered markdown and its links, highlighted code, a zoomed image, a PDF, a download byte for byte, an upload, and a list that follows the disk;
- igni's own credentials cannot be read, by path or through a link made in the project;
- the profile switched off while a terminal and a file are open closes both, and igni itself refuses the direct calls; switched on again, both come back without a reload;
- `allow_terminal: false` wins over the profile; an unreachable igni server changes nothing; an older one leaves a person with both and an app's users with the files only;
- another conversation has its own shells; outside a cloud VM a host that says nothing opens neither.

`host.ts` is also a working reference for a host's backend: the relay carries the
chat, the terminal and the files, and chat-react's `WorkflowsTransport` and
`SchedulesTransport` stand on igni-client's own calls. `/drop` and `/rpc` in it are the
test's own doors: leave them out of a real host.
