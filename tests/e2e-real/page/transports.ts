// The page's half: transports over the test host's SSE streams and POSTs.
// A host writes its own over whatever its backend speaks.

import type { Attachment, ChatEvent, ChatTransport, HistoryTurn, ModeState, Thread } from "@ignite-ember/chat-react";
import type { FilesTransport } from "@ignite-ember/chat-react/files";
import type { SchedulesTransport } from "@ignite-ember/chat-react/schedules";
import type { TerminalInfo, TerminalTransport, WorkspaceAccess } from "@ignite-ember/chat-react/terminal";
import type { WorkflowApprovalEvent, WorkflowEventRecord, WorkflowsTransport } from "@ignite-ember/chat-react/workflows";

export interface Transports {
  chat: ChatTransport;
  workflows: WorkflowsTransport;
  schedules: SchedulesTransport;
  files: FilesTransport;
  terminal: TerminalTransport;
}

/** A terminal as the relay answers it. */
interface OpenedTerminal {
  terminal_id: string;
  shell: string;
  cwd: string;
}

const shell = (t: OpenedTerminal): TerminalInfo => ({ id: t.terminal_id, shell: t.shell, cwd: t.cwd });

async function base64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function transports(base: string): Transports {
  const page = crypto.randomUUID();
  (window as unknown as { e2ePage: string }).e2ePage = page;
  const chatListeners = new Set<(event: ChatEvent) => void>();
  const modeListeners = new Set<(state: ModeState) => void>();
  const workflowListeners = new Set<(event: WorkflowEventRecord) => void>();
  const approvalListeners = new Set<(event: WorkflowApprovalEvent) => void>();
  const chatSource = new EventSource(`${base}/events?page=${page}`);
  let screenSource: EventSource | null = null;
  let workflowRuns = new Set<string>();

  const tell = (event: object) => chatListeners.forEach((l) => l(event as ChatEvent));
  chatSource.onmessage = (message) => {
    const event = JSON.parse(message.data) as ChatEvent & { channel?: string };
    tell(event);
    if (event.type === "push_notification" && event.channel === "permission_mode_changed") {
      void getMode().then((state) => modeListeners.forEach((l) => l(state)));
    }
  };
  // Commands wait until the host holds this page's session; the screens' stream opens then.
  // The browser opens a dropped stream again by itself: the terminal is told both times,
  // since nothing it printed in between arrived.
  chatSource.onerror = () => tell({ type: "workspace_connection", connected: false });
  let ready!: () => void;
  const connected = new Promise<void>((resolve) => (ready = resolve));
  chatSource.addEventListener("ready", () => {
    ready();
    tell({ type: "workspace_connection", connected: true });
    screenSource?.close();
    screenSource = new EventSource(`${base}/screen-events?page=${page}`);
    screenSource.onmessage = (message) => {
      const event = JSON.parse(message.data) as Record<string, any>;
      if (event.type === "push_notification" && event.channel === "workflow_event" && event.payload) {
        const record = event.payload as WorkflowEventRecord;
        workflowRuns.add(record.workflow_run_id);
        workflowListeners.forEach((l) => l(record));
        return;
      }
      if (["run_paused", "requirement_resolved", "requirement_details", "error"].includes(event.type)) {
        approvalListeners.forEach((l) => l(event as WorkflowApprovalEvent));
      }
    };
  });

  async function post<T>(path: string, body: Record<string, unknown>): Promise<T> {
    await connected;
    const res = await fetch(`${base}${path}?page=${page}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const answer = await res.json();
    // `code` is what the terminal reads to tell a shell that is gone from one it could not reach.
    if (!res.ok) throw Object.assign(new Error(answer.error ?? res.statusText), { code: answer.code ?? undefined });
    return answer as T;
  }
  const command = <T>(body: Record<string, unknown>) => post<T>("/command", body);
  const screen = <T>(body: Record<string, unknown>) => post<T>("/screen", body);
  const getMode = () => command<ModeState>({ type: "get_mode" });

  const subscribe = (onEvent: (event: any) => void) => {
    chatListeners.add(onEvent);
    return () => chatListeners.delete(onEvent);
  };
  const upload = async (file: File) =>
    command<Attachment>({ type: "upload", filename: file.name, content_base64: await base64(file) });
  const access = () => command<WorkspaceAccess>({ type: "get_workspace_access" });

  const chat: ChatTransport = {
    subscribe,
    send: (text, attachments) => command({ type: "send", text, attachments }),
    retry: (text) => command({ type: "retry", text }),
    approve: (runId, decisions) => command({ type: "approve", run_id: runId, decisions }),
    cancel: () => command({ type: "cancel" }),
    upload,
    listThreads: () => command<Thread[]>({ type: "list_threads" }),
    openThread: (threadId) => command<HistoryTurn[]>({ type: "open_thread", session_id: threadId }),
    newThread: () => command<{ session_id: string }>({ type: "new_thread" }),
    getMode,
    setMode: (mode) => command<ModeState>({ type: "set_mode", mode }),
    onMode(onState) {
      modeListeners.add(onState);
      return () => modeListeners.delete(onState);
    },
  };

  const workflows: WorkflowsTransport = {
    listWorkflows: () => screen({ op: "workflows.list" }),
    listRuns: () => screen({ op: "workflows.runs" }),
    getRun: (id) => screen({ op: "workflows.get", id }),
    run: (name, args, options) => screen({ op: "workflows.run", name, args, secrets: options?.secrets ?? null }),
    cancel: (id) => screen({ op: "workflows.cancel", id }),
    retry: (id) => screen({ op: "workflows.retry", id }),
    listSecretNames: () => screen({ op: "secret_names" }),
    subscribe(onEvent) {
      workflowListeners.add(onEvent);
      return () => workflowListeners.delete(onEvent);
    },
    subscribeApprovals(onEvent) {
      approvalListeners.add(onEvent);
      return () => approvalListeners.delete(onEvent);
    },
    approve: (runId, decisions) => screen({ op: "workflows.approve", run_id: runId, decisions }),
  };

  const schedules: SchedulesTransport = {
    listTasks: () => screen({ op: "schedules.list" }),
    listRuns: (id) => screen({ op: "schedules.runs", id }),
    create: (spec) => screen({ op: "schedules.create", spec }),
    update: (id, spec) => screen({ op: "schedules.update", id, spec }),
    remove: async (id) => void (await screen({ op: "schedules.remove", id })),
    runNow: async (task) => void (await screen({ op: "schedules.run_now", task })),
    cancel: async (id) => void (await screen({ op: "schedules.cancel", id })),
    listSecretNames: () => screen({ op: "secret_names" }),
  };

  const files: FilesTransport = {
    subscribe,
    access,
    async list() {
      const found = await command<{ matches: string[]; total: number; directories?: string[] }>({ type: "list_files" });
      return { paths: found.matches, total: found.total, folders: found.directories };
    },
    readText: (path) => command({ type: "read_file", path }),
    async readBytes(path) {
      const file = await command<{ data: string; media_type: string | null; size: number }>({ type: "read_file_bytes", path });
      return { data: file.data, mediaType: file.media_type ?? "", size: file.size };
    },
    upload: async (file) => ({ path: (await upload(file)).path, size: file.size }),
  };

  const terminal: TerminalTransport = {
    subscribe,
    access,
    open: async (cols, rows) => shell(await command<OpenedTerminal>({ type: "terminal_open", cols, rows })),
    list: async () => (await command<{ terminals: OpenedTerminal[] }>({ type: "terminal_list" })).terminals.map(shell),
    async attach(id) {
      const attached = await command<OpenedTerminal & { scrollback: string }>({ type: "terminal_attach", terminal_id: id });
      return { ...shell(attached), scrollback: attached.scrollback };
    },
    input: async (id, data) => void (await command({ type: "terminal_input", terminal_id: id, data })),
    resize: async (id, cols, rows) => void (await command({ type: "terminal_resize", terminal_id: id, cols, rows })),
    close: async (id) => void (await command({ type: "terminal_close", terminal_id: id })),
  };

  void workflowRuns;
  return { chat, workflows, schedules, files, terminal };
}
