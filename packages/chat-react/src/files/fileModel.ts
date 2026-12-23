/**
 * What a file is, from its name, and the project's folders from one flat path
 * list. Adapted from igni-app's `fileKind` and `fileTree`: igni serves the
 * workspace as flat, best-first paths (`complete_files`) plus the folders no
 * file lives in, and every level of the tree is derived from them.
 */

/** How the viewer shows a file: Markdown, text, an image, a PDF, or a download only. */
export type FileKind = "markdown" | "text" | "image" | "pdf" | "binary";

const MARKDOWN = new Set(["md", "markdown", "mdx", "mdown", "mkd"]);
// An SVG is shown as the picture: an `<img>` runs none of its scripts.
const IMAGE_MEDIA: Readonly<Record<string, string>> = {
  png: "image/png",
  apng: "image/apng",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
  svg: "image/svg+xml",
};
const BINARY = new Set([
  "zip", "gz", "tgz", "tar", "bz2", "xz", "7z", "rar", "jar", "war",
  "exe", "dll", "so", "dylib", "o", "a", "class", "pyc", "wasm", "bin", "dat",
  "mp3", "wav", "flac", "ogg", "m4a", "aac", "mp4", "mov", "avi", "mkv", "webm",
  "woff", "woff2", "ttf", "otf", "eot", "db", "sqlite", "sqlite3",
  "xlsx", "xls", "docx", "doc", "pptx", "ppt",
]);

/** The last segment of a path. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** A name's extension in lower case, without its dot; `""` for none. */
export function extensionOf(path: string): string {
  const name = baseName(path);
  return name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
}

/** The kind of file at `path`; an unknown extension is read as text. */
export function classify(path: string): FileKind {
  const ext = extensionOf(path);
  if (MARKDOWN.has(ext)) return "markdown";
  if (Object.hasOwn(IMAGE_MEDIA, ext)) return "image";
  if (ext === "pdf") return "pdf";
  if (BINARY.has(ext)) return "binary";
  return "text";
}

/** A text read that is really binary: a NUL byte survives the decode, which no real text has. */
export function looksBinary(contents: string): boolean {
  return contents.includes("\u0000");
}

/** The data URL an image is drawn from; its name says the type where igni named none. */
export function imageDataUrl(path: string, mediaType: string, base64: string): string {
  const ext = extensionOf(path);
  const known = Object.hasOwn(IMAGE_MEDIA, ext) ? IMAGE_MEDIA[ext] : "application/octet-stream";
  return `data:${mediaType || known};base64,${base64}`;
}

/** One row of the navigator: a folder to go into, or a file to open. */
export interface FileEntry {
  /** The last segment of its path: what the row shows. */
  name: string;
  /** The folder's or file's path. */
  path: string;
  /** A folder or a file. */
  kind: "dir" | "file";
}

/** The rows to show, and whether there were more. */
export interface FileRows {
  /** The rows, best first. */
  rows: FileEntry[];
  /** Whether some were left out. */
  capped: boolean;
}

/** What the search box asks for: a folder, narrowed by `term`, or `term` anywhere. */
export interface FileQuery {
  /** The folder shown; `""` is the top. */
  dir: string;
  /** What narrows it, or what is looked for. */
  term: string;
  /** `find` looks at every path, `browse` lists one folder. */
  mode: "browse" | "find";
}

/** The folder above `dir`; `""` is the top. */
export function parentDir(dir: string): string {
  const cut = dir.lastIndexOf("/");
  return cut < 0 ? "" : dir.slice(0, cut);
}

/** Folders first, then by name with case aside. */
function byName(a: FileEntry, b: FileEntry): number {
  if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
  const [x, y] = [a.name.toLowerCase(), b.name.toLowerCase()];
  return x < y ? -1 : x > y ? 1 : 0;
}

/** Whether the letters of `needle` come in `haystack` in order, case aside (`cfg` in `config`). */
export function subsequence(haystack: string, needle: string): boolean {
  const hay = haystack.toLowerCase();
  const need = needle.toLowerCase();
  let i = 0;
  for (let j = 0; j < hay.length && i < need.length; j++) if (hay[j] === need[i]) i++;
  return i === need.length;
}

/** The folders, then files, directly in `dir`; `folders` are the ones no file lives in. */
export function browse(paths: readonly string[], dir: string, folders: readonly string[] = []): FileEntry[] {
  const prefix = dir ? `${dir}/` : "";
  const dirs = new Set<string>();
  const files: FileEntry[] = [];
  for (const folder of folders) {
    if (folder.startsWith(prefix) && folder.length > prefix.length) dirs.add(folder.slice(prefix.length).split("/", 1)[0]);
  }
  for (const path of paths) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    if (!rest) continue;
    const slash = rest.indexOf("/");
    if (slash < 0) files.push({ name: rest, path, kind: "file" });
    else dirs.add(rest.slice(0, slash));
  }
  return [...[...dirs].map((name): FileEntry => ({ name, path: prefix + name, kind: "dir" })), ...files].sort(byName);
}

/** How well a path answers `term` (in lower case): its name starts with it, holds it, or the path has its letters in order. */
function rankOf(path: string, term: string): number | null {
  const name = baseName(path).toLowerCase();
  if (name.startsWith(term)) return 0;
  if (name.includes(term)) return 1;
  return subsequence(path, term) ? 2 : null;
}

/** The files anywhere that answer `term`, best first: by name, then the shortest path. */
export function findFiles(paths: readonly string[], term: string, limit: number): FileRows {
  const wanted = term.trim().toLowerCase();
  if (!wanted) return { rows: [], capped: false };
  const hits: { path: string; rank: number }[] = [];
  for (const path of paths) {
    const rank = rankOf(path, wanted);
    if (rank !== null) hits.push({ path, rank });
  }
  hits.sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || (a.path < b.path ? -1 : 1));
  return {
    rows: hits.slice(0, limit).map(({ path }): FileEntry => ({ name: baseName(path), path, kind: "file" })),
    capped: hits.length > limit,
  };
}

/** The files that answer `term`, best first, at most `limit`. */
export function find(paths: readonly string[], term: string, limit = 200): FileEntry[] {
  return findFiles(paths, term, limit).rows;
}

/** Read the search box: up to its last `/` is a folder and the rest narrows it; without one it looks everywhere. */
export function readQuery(raw: string): FileQuery {
  const text = raw.replace(/^[\s/]+/, "");
  const slash = text.lastIndexOf("/");
  if (slash < 0) return { dir: "", term: text, mode: text ? "find" : "browse" };
  return { dir: text.slice(0, slash), term: text.slice(slash + 1), mode: "browse" };
}

/** The rows for what the search box holds. */
export function entriesFor(paths: readonly string[], raw: string, limit: number, folders: readonly string[] = []): FileRows {
  const query = readQuery(raw);
  if (query.mode === "find") return findFiles(paths, query.term, limit);
  const rows = browse(paths, query.dir, folders).filter((entry) => subsequence(entry.name, query.term));
  return { rows: rows.slice(0, limit), capped: rows.length > limit };
}
