// The page's half: chat-react's transports over the example backend's SSE stream
// and POST /command. A host writes its own over whatever its backend speaks.

import type { Attachment, ChatEvent, ChatTransport, HistoryTurn, ModeState, Thread } from "@ignite-ember/chat-react";
import type { FilesTransport } from "@ignite-ember/chat-react/files";
import type { TerminalInfo, TerminalTransport, WorkspaceAccess } from "@ignite-ember/chat-react/terminal";

export interface Transports {
  chat: ChatTransport;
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

export function httpTransport(base: string): Transports {
  const page = crypto.randomUUID();
  const listeners = new Set<(event: ChatEvent) => void>();
  const tell = (event: object) => listeners.forEach((l) => l(event as ChatEvent));
  // Commands wait until the backend holds this page's session (its `ready` event).
  let ready!: () => void;
  const connected = new Promise<void>((resolve) => (ready = resolve));

  const stream = new EventSource(`${base}/events?page=${page}`);
  stream.onmessage = (message) => tell(JSON.parse(message.data));
  // The browser opens a dropped stream again by itself. The terminal is told both times:
  // nothing it printed in between arrived, so it attaches again.
  stream.onerror = () => tell({ type: "workspace_connection", connected: false });
  stream.addEventListener("ready", () => {
    ready();
    tell({ type: "workspace_connection", connected: true });
  });

  async function command<T>(body: Record<string, unknown>): Promise<T> {
    await connected;
    const res = await fetch(`${base}/command?page=${page}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const answer = await res.json();
    // `code` tells the terminal a shell that is gone from one it could not reach.
    if (!res.ok) throw Object.assign(new Error(answer.error ?? res.statusText), { code: answer.code ?? undefined });
    return answer as T;
  }

  const subscribe = (onEvent: (event: any) => void) => {
    listeners.add(onEvent);
    return () => listeners.delete(onEvent);
  };
  const access = () => command<WorkspaceAccess>({ type: "get_workspace_access" });

  async function upload(file: File): Promise<Attachment> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return command({ type: "upload", filename: file.name, content_base64: btoa(binary) });
  }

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
    getMode: () => command<ModeState>({ type: "get_mode" }),
    setMode: (mode) => command<ModeState>({ type: "set_mode", mode }),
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

  return { chat, files, terminal };
}
