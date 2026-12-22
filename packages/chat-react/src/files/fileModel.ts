/**
 * What a file is, from its name, and one folder of a flat path list.
 * Adapted from igni-app's `fileKind` and `fileTree`: igni serves the
 * workspace as one flat, best-first list of paths (`complete_files`), and
 * every folder level is derived from it.
 */

/** How the viewer shows a file: Markdown, text, an image, or a download only. */
export type FileKind = "markdown" | "text" | "image" | "binary";

const MARKDOWN = new Set(["md", "markdown", "mdx", "mdown", "mkd"]);
const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "apng", "svg"]);
const BINARY = new Set([
  "pdf", "zip", "gz", "tgz", "tar", "bz2", "xz", "7z", "rar", "jar", "war",
  "exe", "dll", "so", "dylib", "o", "a", "class", "pyc", "wasm", "bin", "dat",
  "mp3", "wav", "flac", "ogg", "m4a", "aac", "mp4", "mov", "avi", "mkv", "webm",
  "woff", "woff2", "ttf", "otf", "eot", "db", "sqlite", "sqlite3",
  "xlsx", "xls", "docx", "doc", "pptx", "ppt",
]);

/** The last segment of a path. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The kind of file at `path`; an unknown extension is read as text. */
export function classify(path: string): FileKind {
  const name = baseName(path);
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  if (MARKDOWN.has(ext)) return "markdown";
  if (IMAGE.has(ext)) return "image";
  if (BINARY.has(ext)) return "binary";
  return "text";
}

/** A text read that is really binary: a NUL byte survives the decode, which no real text has. */
export function looksBinary(contents: string): boolean {
  return contents.includes("\u0000");
}

/** One row of a folder: a sub-folder or a file. */
export interface FileEntry {
  /** The last segment of its path: what the row shows. */
  name: string;
  /** The folder's or file's path. */
  path: string;
  /** A folder or a file. */
  kind: "dir" | "file";
}

/** The folder above `dir`; `""` is the top. */
export function parentDir(dir: string): string {
  const cut = dir.lastIndexOf("/");
  return cut < 0 ? "" : dir.slice(0, cut);
}

/** The folders, then files, directly in `dir`, each sorted by name. */
export function browse(paths: readonly string[], dir: string): FileEntry[] {
  const prefix = dir ? `${dir}/` : "";
  const dirs = new Set<string>();
  const files: FileEntry[] = [];
  for (const path of paths) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    if (!rest) continue;
    const slash = rest.indexOf("/");
    if (slash < 0) files.push({ name: rest, path, kind: "file" });
    else dirs.add(rest.slice(0, slash));
  }
  const byName = (a: FileEntry, b: FileEntry) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  return [
    ...[...dirs].map((name): FileEntry => ({ name, path: prefix + name, kind: "dir" })).sort(byName),
    ...files.sort(byName),
  ];
}

/** Every path containing `term` (case aside), at most `limit`. */
export function find(paths: readonly string[], term: string, limit = 200): FileEntry[] {
  const t = term.trim().toLowerCase();
  if (!t) return [];
  const hits: FileEntry[] = [];
  for (const path of paths) {
    if (path.toLowerCase().includes(t)) hits.push({ name: baseName(path), path, kind: "file" });
    if (hits.length >= limit) break;
  }
  return hits;
}
