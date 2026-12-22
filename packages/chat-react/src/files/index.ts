"use client";
// @ignite-ember/chat-react/files: igni's workspace files for a host's own
// app — browse, search, preview, download, and upload unless read-only —
// over a transport the host's backend implements.

export { Files, saveBytes, type FilesProps } from "./Files.js";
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
export type * from "./transport.js";
