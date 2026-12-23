/** igni's base64 bytes as the browser takes them. */

import type { FileBytes } from "./transport.js";

/** Base64 as a blob of `type`. */
export function blobOf(base64: string, type: string): Blob {
  return new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type });
}

/** Save `bytes` as `name` through the browser's download. */
export function saveBytes(name: string, bytes: FileBytes): void {
  if (typeof URL.createObjectURL !== "function") return;
  const url = URL.createObjectURL(blobOf(bytes.data, bytes.mediaType || "application/octet-stream"));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
