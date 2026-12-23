// The page's half: a `ChatTransport` over the example backend's SSE stream
// and POST /command. A host writes its own over whatever its backend speaks.

import type { Attachment, ChatEvent, ChatTransport, HistoryTurn, ModeState, Thread } from "@ignite-ember/chat-react";

export function httpTransport(base: string): ChatTransport {
  const page = crypto.randomUUID();
  const listeners = new Set<(event: ChatEvent) => void>();
  let source: EventSource | null = null;
  // Commands wait until the backend holds this page's session (its `ready` event).
  let ready!: () => void;
  const connected = new Promise<void>((resolve) => (ready = resolve));

  function open(): EventSource {
    const stream = new EventSource(`${base}/events?page=${page}`);
    stream.addEventListener("ready", () => ready());
    stream.onmessage = (message) => listeners.forEach((l) => l(JSON.parse(message.data) as ChatEvent));
    return stream;
  }
  source = open();

  async function command<T>(body: Record<string, unknown>): Promise<T> {
    await connected;
    const res = await fetch(`${base}/command?page=${page}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const answer = await res.json();
    if (!res.ok) throw new Error(answer.error ?? res.statusText);
    return answer as T;
  }

  return {
    subscribe(onEvent) {
      listeners.add(onEvent);
      source ??= open();
      return () => {
        listeners.delete(onEvent);
      };
    },
    send: (text, attachments) => command({ type: "send", text, attachments }),
    retry: (text) => command({ type: "retry", text }),
    approve: (runId, decisions) => command({ type: "approve", run_id: runId, decisions }),
    cancel: () => command({ type: "cancel" }),
    async upload(file) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return command<Attachment>({ type: "upload", filename: file.name, content_base64: btoa(binary) });
    },
    listThreads: () => command<Thread[]>({ type: "list_threads" }),
    openThread: (threadId) => command<HistoryTurn[]>({ type: "open_thread", session_id: threadId }),
    newThread: () => command<{ session_id: string }>({ type: "new_thread" }),
    getMode: () => command<ModeState>({ type: "get_mode" }),
    setMode: (mode) => command<ModeState>({ type: "set_mode", mode }),
  };
}
