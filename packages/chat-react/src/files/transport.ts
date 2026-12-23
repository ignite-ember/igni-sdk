/**
 * How the files screen reaches igni: through the host's own backend, which
 * calls igni's file RPCs (with `@ignite-ember/igni-client`) for the session's
 * workspace. Each method names the RPC it stands for. Reading is sandboxed by
 * igni to the workspace; nothing here writes a file except `upload`.
 */

import type { WorkspaceTransport } from "../screens/workspace.js";

/** The workspace's files, as one flat list (`complete_files` with an empty query). */
export interface WorkspaceFiles {
  /** Workspace-relative paths, best first. */
  paths: string[];
  /** How many files there are; more than `paths.length` when the list was cut. */
  total: number;
  /** Folders no listed file lives in (igni's `directories`), which the paths cannot name. */
  folders?: string[];
}

/** A text file's contents (`read_file`, capped by igni at 256 KiB). */
export interface TextFile {
  /** The text, decoded as UTF-8. */
  contents: string;
  /** Its size in bytes. */
  size: number;
  /** The language igni detected, for highlighting. */
  language?: string;
}

/** A file's bytes (`read_file_bytes`, capped by igni at 10 MiB). */
export interface FileBytes {
  /** Base64. */
  data: string;
  /** e.g. `image/png`; empty when igni could not tell. */
  mediaType: string;
  /** Its size in bytes. */
  size: number;
}

/** A file stored by `upload` (`upload_attachment`). */
export interface UploadedFile {
  /** Where igni stored it: a path, or an `attachment:<id>` reference. */
  path: string;
  /** Its size in bytes. */
  size: number;
}

/**
 * The files screen's way to igni, through the host's backend. With `subscribe`
 * the list follows igni's `files_changed`; with `access` the screen shows
 * whether files are open here.
 */
export interface FilesTransport extends WorkspaceTransport {
  /** The workspace's files (`complete_files`). */
  list(): Promise<WorkspaceFiles>;
  /** A text file (`read_file`). */
  readText(path: string): Promise<TextFile>;
  /** A file's bytes, for an image, a PDF and downloads (`read_file_bytes`). */
  readBytes(path: string): Promise<FileBytes>;
  /** Store a file for the session (`upload_attachment`). Optional: left out, there is no Upload. */
  upload?(file: File): Promise<UploadedFile>;
}
