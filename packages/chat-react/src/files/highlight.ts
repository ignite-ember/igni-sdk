/**
 * Syntax highlighting for the viewer: one self-contained HTML fragment per
 * source line, so each line can sit beside its number. A highlighted span (a
 * block comment, a multi-line string) can straddle newlines, so
 * {@link splitHighlightedLines} closes every open span at a break and opens it
 * again after it. Adapted from igni-app.
 */

import hljs from "highlight.js/lib/common";

import { extensionOf } from "./fileModel.js";

/** Above this many characters a file in no known language stays plain: guessing runs every grammar over all of it. */
export const GUESS_BELOW = 20_000;

/** igni's language names and extensions that highlight.js calls something else. */
const LANGUAGE_ALIAS: ReadonlyMap<string, string> = new Map([
  ["js", "javascript"], ["jsx", "javascript"], ["ts", "typescript"], ["tsx", "typescript"],
  ["py", "python"], ["rb", "ruby"], ["sh", "bash"], ["shell", "bash"],
  ["yml", "yaml"], ["md", "markdown"], ["mdx", "markdown"], ["html", "xml"],
  ["htm", "xml"], ["vue", "xml"], ["cs", "csharp"], ["c++", "cpp"],
  ["cc", "cpp"], ["h", "cpp"], ["hpp", "cpp"], ["kt", "kotlin"],
  ["rs", "rust"], ["text", "plaintext"], ["txt", "plaintext"],
]);

/** highlight.js's name for the file's language: igni's word where highlight.js knows it, else the extension's; `""` to guess. */
export function resolveLanguage(path: string, named = ""): string {
  const ext = extensionOf(path);
  for (const candidate of [named, LANGUAGE_ALIAS.get(named), ext, LANGUAGE_ALIAS.get(ext)]) {
    if (candidate && hljs.getLanguage(candidate)) return candidate;
  }
  return "";
}

/** The highlighted HTML of a whole file; escaped text where it cannot be highlighted. */
function highlightAll(code: string, language: string): string {
  try {
    if (language) return hljs.highlight(code, { language, ignoreIllegals: true }).value;
    return code.length < GUESS_BELOW ? hljs.highlightAuto(code).value : escapeHtml(code);
  } catch {
    return escapeHtml(code);
  }
}

/** Text as HTML that reads as that text. */
function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Split highlighted HTML into one self-contained fragment per line. Its only
 * markup is `<span class="…">` and `</span>` around escaped text, and no tag
 * holds a newline, so reading it tag by tag is enough.
 */
export function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  const openStack: string[] = [];
  let current = "";

  const closeOpen = () => openStack.map(() => "</span>").join("");
  const reopen = () => openStack.join("");

  const tokens = html.match(/<[^>]+>|[^<]+/g) ?? [];
  for (const token of tokens) {
    if (token[0] === "<") {
      if (token.startsWith("</")) openStack.pop();
      else if (!token.endsWith("/>")) openStack.push(token);
      current += token;
      continue;
    }
    const parts = token.split("\n");
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) {
        lines.push(current + closeOpen());
        current = reopen();
      }
      current += parts[i];
    }
  }
  lines.push(current);

  // The newline a file ends in starts no line of its own.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** One highlighted HTML fragment per line of `code`. */
export function highlightToLines(code: string, language: string): string[] {
  return splitHighlightedLines(highlightAll(code, language));
}
