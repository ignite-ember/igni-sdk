"use client";
/** The project's files as igni has them now: the list, the shown file, and when to read them again. */

import { useCallback, useEffect, useRef, useState } from "react";

import { messageOf } from "../screens/parts.js";
import { readWorkspaceEvent, type WorkspaceSignal } from "../screens/workspace.js";
import { classify, looksBinary } from "./fileModel.js";
import type { FileBytes, FilesTransport, TextFile, WorkspaceFiles } from "./transport.js";

/** How long the signals to read again are gathered before one read answers them all. */
export const FRESH_DEBOUNCE_MS = 150;

/** The list, and why it could not be read. A list once read stays when a later read fails. */
export interface ProjectList {
  files: WorkspaceFiles | null;
  error: string;
  /** Read the list again. */
  reload: () => Promise<void>;
}

/** The workspace's file list; none is asked for while `on` is false. */
export function useProjectList(transport: FilesTransport, on: boolean): ProjectList {
  const [files, setFiles] = useState<WorkspaceFiles | null>(null);
  const [error, setError] = useState("");
  const asked = useRef(0);

  const reload = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const next = await transport.list();
      if (turn !== asked.current) return;
      setFiles(next);
      setError("");
    } catch (e) {
      if (turn === asked.current) setError(messageOf(e));
    }
  }, [transport]);

  useEffect(() => {
    setFiles(null);
    setError("");
    if (on) void reload();
    return () => {
      asked.current++;
    };
  }, [on, reload]);
  return { files, error, reload };
}

/** The shown file, by what there is to draw. */
export type ShownFile =
  | { state: "none" }
  | { state: "loading"; path: string }
  | { state: "text"; path: string; file: TextFile }
  | { state: "bytes"; path: string; bytes: FileBytes }
  | { state: "binary"; path: string }
  | { state: "failed"; path: string; message: string };

async function readShown(transport: FilesTransport, path: string): Promise<ShownFile> {
  const kind = classify(path);
  if (kind === "binary") return { state: "binary", path };
  if (kind === "image" || kind === "pdf") return { state: "bytes", path, bytes: await transport.readBytes(path) };
  const file = await transport.readText(path);
  return looksBinary(file.contents) ? { state: "binary", path } : { state: "text", path, file };
}

/** Whether a file read again is the one already drawn, which then need not be drawn again. */
function same(a: ShownFile, b: ShownFile): boolean {
  if (a.state === "text" && b.state === "text") return a.file.contents === b.file.contents;
  if (a.state === "bytes" && b.state === "bytes") return a.bytes.data === b.bytes.data;
  return a.state === "binary" && b.state === "binary";
}

/** The file at `path` (`""` for none), and a quiet read of it again: one that fails keeps what is shown. */
export function useShownFile(transport: FilesTransport, path: string): [ShownFile, () => void] {
  const [shown, setShown] = useState<ShownFile>({ state: "none" });
  const asked = useRef(0);

  const read = useCallback(
    async (quiet: boolean) => {
      const turn = ++asked.current;
      if (!path) return setShown({ state: "none" });
      if (!quiet) setShown({ state: "loading", path });
      let next: ShownFile;
      try {
        next = await readShown(transport, path);
      } catch (e) {
        next = { state: "failed", path, message: messageOf(e) };
      }
      if (turn !== asked.current) return;
      setShown((was) => {
        const drawn = was.state === "text" || was.state === "bytes" || was.state === "binary";
        return drawn && (next.state === "failed" || same(was, next)) ? was : next;
      });
    },
    [transport, path],
  );

  useEffect(() => {
    void read(false);
    return () => {
      asked.current++;
    };
  }, [read]);

  const reread = useCallback(() => void read(true), [read]);
  // Until the effect ran for a new path, the last file is not that one's.
  const current = path === ("path" in shown ? shown.path : "") ? shown : ({ state: "loading", path } as const);
  return [path ? current : { state: "none" }, reread];
}

/** igni said files changed, the way to it is back, or the chat is in another thread. */
function speaksOfFiles(signal: WorkspaceSignal): boolean {
  if (signal.kind === "push") return signal.channel === "files_changed";
  return signal.kind === "entered" || signal.connected;
}

/** Call `fresh` when the files may have changed: igni said so, the way to igni came back, or the person did. */
export function useFreshSignals(transport: FilesTransport, on: boolean, fresh: () => void): void {
  const latest = useRef(fresh);
  latest.current = fresh;
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => latest.current(), FRESH_DEBOUNCE_MS);
    };
    const stop = transport.subscribe?.((event) => {
      const signal = readWorkspaceEvent(event);
      if (signal && speaksOfFiles(signal)) soon();
    });
    const seen = () => {
      if (document.visibilityState === "visible") soon();
    };
    window.addEventListener("focus", soon);
    document.addEventListener("visibilitychange", seen);
    return () => {
      clearTimeout(timer);
      stop?.();
      window.removeEventListener("focus", soon);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [transport, on]);
}
