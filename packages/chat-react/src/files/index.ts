"use client";
// @ignite-ember/chat-react/files: igni's workspace files, read-only, for a
// host's own app — browse, search, open, download, and upload unless read-only
// — over a transport the host's backend implements.

export { Files, saveBytes, type FilesFeatures, type FilesProps } from "./Files.js";
export {
  baseName,
  browse,
  classify,
  find,
  looksBinary,
  parentDir,
  type FileEntry,
  type FileKind,
} from "./fileModel.js";
export { FILES_LABELS, type FilesLabels } from "./labels.js";
export type { FileBytes, FilesTransport, TextFile, UploadedFile, WorkspaceFiles } from "./transport.js";
export type { WorkspaceAccess, WorkspaceEvent, WorkspaceTransport } from "../screens/workspace.js";
