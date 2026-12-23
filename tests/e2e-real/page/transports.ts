// The page's half: transports over the test host's SSE streams and POSTs.
// A host writes its own over whatever its backend speaks.

import type { Attachment, ChatEvent, ChatTransport, HistoryTurn, ModeState, Thread } from "@ignite-ember/chat-react";
import type { FilesTransport } from "@ignite-ember/chat-react/files";
import type { SchedulesTransport } from "@ignite-ember/chat-react/schedules";
import type { WorkflowApprovalEvent, WorkflowEventRecord, WorkflowsTransport } from "@ignite-ember/chat-react/workflows";

export interface Transports {
  chat: ChatTransport;
  workflows: WorkflowsTransport;
  schedules: SchedulesTransport;
  files: FilesTransport;
}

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

  chatSource.onmessage = (message) => {
    const event = JSON.parse(message.data) as ChatEvent & { channel?: string };
    chatListeners.forEach((l) => l(event));
    if (event.type === "push_notification" && event.channel === "permission_mode_changed") {
      void getMode().then((state) => modeListeners.forEach((l) => l(state)));
    }
  };
  // Commands wait until the host holds this page's session; the screens' stream opens then.
  let ready!: () => void;
  const connected = new Promise<void>((resolve) => (ready = resolve));
  chatSource.addEventListener("ready", () => {
    ready();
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
    if (!res.ok) throw new Error(answer.error ?? res.statusText);
    return answer as T;
  }
  const command = <T>(body: Record<string, unknown>) => post<T>("/command", body);
  const screen = <T>(body: Record<string, unknown>) => post<T>("/screen", body);
  const getMode = () => command<ModeState>({ type: "get_mode" });

  const chat: ChatTransport = {
    subscribe(onEvent) {
      chatListeners.add(onEvent);
      return () => chatListeners.delete(onEvent);
    },
    send: (text, attachments) => command({ type: "send", text, attachments }),
    retry: (text) => command({ type: "retry", text }),
    approve: (runId, decisions) => command({ type: "approve", run_id: runId, decisions }),
    cancel: () => command({ type: "cancel" }),
    upload: async (file) => command<Attachment>({ type: "upload", filename: file.name, content_base64: await base64(file) }),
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
    list: () => screen({ op: "files.list" }),
    readText: (path) => screen({ op: "files.read", path }),
    readBytes: (path) => screen({ op: "files.read_bytes", path }),
    upload: async (file) => screen({ op: "files.upload", filename: file.name, content_base64: await base64(file) }),
  };

  void workflowRuns;
  return { chat, workflows, schedules, files };
}
