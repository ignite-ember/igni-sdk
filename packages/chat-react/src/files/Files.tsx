"use client";
/**
 * The files screen: the session's workspace by folder, a search over every
 * path, and one file previewed (text, Markdown or an image) with a download.
 * An upload stores a file for the session, unless the screen is read-only.
 * Adapted from igni-app's files dock.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { UploadIcon } from "../Icons.js";
import { PlainMarkdown } from "../markdown/PlainMarkdown.js";
import { Button } from "../page/Button.js";
import { BackButton, EmptyNote, RefreshButton, Skeleton, ErrorNote, messageOf } from "../screens/parts.js";
import { ScreenFrame, type ScreenLook } from "../screens/ScreenFrame.js";
import { baseName, browse, classify, find, looksBinary, parentDir } from "./fileModel.js";
import type { FileBytes, FilesTransport, TextFile, WorkspaceFiles } from "./transport.js";

/** The files screen's props: its transport, whether it may upload, and its look. */
export interface FilesProps extends ScreenLook {
  /** The way to igni's file RPCs, through the host's backend. */
  transport: FilesTransport;
  /** No Upload, even when the transport can. */
  readOnly?: boolean;
  /** Told of each upload, with where igni stored it. */
  onUploaded?: (path: string) => void;
  /** The screen's heading; "Files" by default. */
  title?: string;
}

type Preview =
  | { state: "none" }
  | { state: "loading"; path: string }
  | { state: "text"; path: string; file: TextFile }
  | { state: "image"; path: string; bytes: FileBytes }
  | { state: "binary"; path: string }
  | { state: "error"; path: string; message: string };

/** Save `bytes` as `name` through the browser's download. */
export function saveBytes(name: string, bytes: FileBytes): void {
  if (typeof URL.createObjectURL !== "function") return;
  const raw = atob(bytes.data);
  const data = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([data], { type: bytes.mediaType || "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** igni's workspace files: browse, search, preview, download, and upload unless read-only. */
export function Files({ transport, readOnly = false, onUploaded, title = "Files", ...look }: FilesProps) {
  const [files, setFiles] = useState<WorkspaceFiles | null>(null);
  const [dir, setDir] = useState("");
  const [term, setTerm] = useState("");
  const [preview, setPreview] = useState<Preview>({ state: "none" });
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [uploading, setUploading] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const opening = useRef("");

  const reload = useCallback(async () => {
    setError("");
    try {
      setFiles(await transport.list());
    } catch (e) {
      setError(messageOf(e));
    }
  }, [transport]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const open = async (path: string) => {
    opening.current = path;
    setPreview({ state: "loading", path });
    const kind = classify(path);
    try {
      let next: Preview;
      if (kind === "binary") next = { state: "binary", path };
      else if (kind === "image") next = { state: "image", path, bytes: await transport.readBytes(path) };
      else {
        const file = await transport.readText(path);
        next = looksBinary(file.contents) ? { state: "binary", path } : { state: "text", path, file };
      }
      if (opening.current === path) setPreview(next);
    } catch (e) {
      if (opening.current === path) setPreview({ state: "error", path, message: messageOf(e) });
    }
  };

  const download = async (path: string) => {
    setError("");
    try {
      saveBytes(baseName(path), await transport.readBytes(path));
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const upload = async (list: FileList | null) => {
    if (!list || !transport.upload) return;
    const failures: string[] = [];
    for (const file of Array.from(list)) {
      setUploading(file.name);
      try {
        const stored = await transport.upload(file);
        setNote(`Uploaded ${file.name}.`);
        onUploaded?.(stored.path);
      } catch (e) {
        failures.push(`${file.name}: ${messageOf(e)}`);
      }
    }
    setUploading(null);
    if (picker.current) picker.current.value = "";
    await reload();
    if (failures.length > 0) setError(failures.join("; "));
  };

  const paths = files?.paths ?? [];
  const searching = term.trim() !== "";
  const entries = searching ? find(paths, term) : browse(paths, dir);
  const canUpload = !readOnly && Boolean(transport.upload);
  const crumbs = dir ? dir.split("/") : [];
  const selectedPath = preview.state === "none" ? "" : preview.path;

  const navigator = (
    <div className="igni-screen-lists" aria-label="Workspace">
      <input
        type="search"
        className="igni-screen-input"
        aria-label="Find a file"
        placeholder="Find a file…"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      />
      {!searching && (
        <nav className="igni-files-crumbs" aria-label="Folder">
          <button type="button" className="igni-files-crumb" onClick={() => setDir("")} aria-current={dir === "" ? "true" : undefined}>
            Workspace
          </button>
          {crumbs.map((part, i) => {
            const path = crumbs.slice(0, i + 1).join("/");
            return (
              <span key={path}>
                <span aria-hidden="true"> / </span>
                <button type="button" className="igni-files-crumb" onClick={() => setDir(path)} aria-current={dir === path ? "true" : undefined}>
                  {part}
                </button>
              </span>
            );
          })}
        </nav>
      )}
      {files === null && !error && <Skeleton label="Reading the workspace" rows={5} />}
      {files !== null && entries.length === 0 && <EmptyNote>{searching ? "No file matches." : "This folder is empty."}</EmptyNote>}
      <ul className="igni-screen-list">
        {!searching && dir && (
          <li>
            <button type="button" className="igni-screen-item igni-files-entry" onClick={() => setDir(parentDir(dir))}>
              <span className="igni-screen-item-title">..</span>
            </button>
          </li>
        )}
        {entries.map((entry) => (
          <li key={entry.path}>
            <button
              type="button"
              className="igni-screen-item igni-files-entry"
              data-kind={entry.kind}
              aria-current={selectedPath === entry.path ? "true" : undefined}
              onClick={() => (entry.kind === "dir" ? setDir(entry.path) : void open(entry.path))}
            >
              <span className="igni-screen-item-title">
                {entry.kind === "dir" ? `${entry.name}/` : entry.name}
              </span>
              {searching && <span className="igni-screen-item-sub">{parentDir(entry.path) || "Workspace"}</span>}
            </button>
          </li>
        ))}
      </ul>
      {files && files.total > files.paths.length && (
        <p className="igni-screen-note">
          Showing {files.paths.length} of {files.total} files; search to find the rest.
        </p>
      )}
    </div>
  );

  const viewer = (compact: boolean) => {
    if (preview.state === "none") return <EmptyNote>Pick a file to preview it.</EmptyNote>;
    const { path } = preview;
    return (
      <article key={path} className="igni-files-view" aria-label={baseName(path)}>
        <header className="igni-wf-run-head">
          {compact && <BackButton onClick={() => setPreview({ state: "none" })} />}
          <h3 className="igni-wf-run-name" title={path}>
            {baseName(path)}
          </h3>
          <span className="igni-wf-run-actions">
            <Button variant="secondary" size="sm" onClick={() => void download(path)}>
              Download
            </Button>
          </span>
        </header>
        {preview.state === "loading" && <Skeleton label={`Reading ${baseName(path)}`} rows={6} />}
        {preview.state === "error" && <ErrorNote>{preview.message}</ErrorNote>}
        {preview.state === "binary" && <EmptyNote>No preview for this kind of file. Download it to open it.</EmptyNote>}
        {preview.state === "image" && (
          <img
            className="igni-files-image"
            alt={baseName(path)}
            src={`data:${preview.bytes.mediaType || "image/png"};base64,${preview.bytes.data}`}
          />
        )}
        {preview.state === "text" &&
          (classify(path) === "markdown" ? (
            <div className="igni-files-markdown">
              <PlainMarkdown text={preview.file.contents} />
            </div>
          ) : (
            <pre className="igni-files-text">
              <code>{preview.file.contents}</code>
            </pre>
          ))}
      </article>
    );
  };

  return (
    <ScreenFrame
      title={title}
      {...look}
      actions={
        <>
          <RefreshButton onClick={() => void reload()} />
          {canUpload && (
            <>
              <Button variant="primary" size="sm" icon={<UploadIcon size={14} />} onClick={() => picker.current?.click()}>
                Upload
              </Button>
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                aria-label="Files to upload"
                onChange={(e) => void upload(e.target.files)}
              />
            </>
          )}
        </>
      }
    >
      {(compact) => (
        <>
          {error && <ErrorNote>{error}</ErrorNote>}
          {uploading && (
            <div className="igni-upload" role="progressbar" aria-label={`Uploading ${uploading}`}>
              <span className="igni-screen-note">Uploading {uploading}…</span>
              <span className="igni-upload-track" aria-hidden="true">
                <span className="igni-upload-bar" />
              </span>
            </div>
          )}
          {note && !uploading && (
            <p className="igni-screen-note" role="status">
              {note}
            </p>
          )}
          {compact ? (
            preview.state === "none" ? navigator : <div className="igni-screen-detail">{viewer(true)}</div>
          ) : (
            <div className="igni-screen-split">
              {navigator}
              <div className="igni-screen-detail">{viewer(false)}</div>
            </div>
          )}
        </>
      )}
    </ScreenFrame>
  );
}
