"use client";
/**
 * A Markdown file, rendered. Unlike a reply, whose HTML stays text, a file may
 * hold the HTML real READMEs lean on (centred titles, `<details>`, badges), so
 * raw HTML is read here and then sanitised: no scripts, frames, event handlers
 * or inline styles. A link to another file of the project opens it in the
 * viewer, `#heading` scrolls to it, and only a real outward address leaves.
 * Adapted from igni-app.
 */

import { useMemo, type AnchorHTMLAttributes, type ImgHTMLAttributes, type SourceHTMLAttributes } from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";

import { MarkdownPre } from "./ChatMarkdown.js";
import { rehypeHeadingSlugs } from "./headingSlugs.js";

/**
 * What a file's HTML may hold: the sanitizer's default, plus what READMEs lay
 * themselves out with. `style` stays out, as it could draw over the host's page.
 */
const SCHEMA = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), "picture", "source", "details", "summary", "kbd", "sub", "sup", "mark"],
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(defaultSchema.attributes?.["*"] ?? []), "align"],
    img: [...(defaultSchema.attributes?.img ?? []), "align", "width", "height", "loading"],
    source: ["srcSet", "media", "type"],
  },
};

const REMARK_PLUGINS = [remarkGfm];
// Highlighting comes last: its spans are added to HTML that is already clean.
const REHYPE_PLUGINS = [rehypeRaw, rehypeHeadingSlugs, [rehypeSanitize, SCHEMA], rehypeHighlight] as Options["rehypePlugins"];

/** An address with a scheme, or one that borrows the page's: neither names a file of the project. */
function isOutward(href: string): boolean {
  return /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href);
}

/** The project's path for a link found in a file of `baseDir`; one from `/` starts at the top. */
export function resolveProjectPath(baseDir: string, href: string): string {
  const bare = href.split(/[?#]/, 1)[0];
  const from = bare.startsWith("/") || !baseDir ? [] : baseDir.split("/");
  const out: string[] = [];
  for (const part of [...from, ...bare.split("/")]) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

/** A path as written in a link, with its `%20`s read. */
function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** An image of the web. One of the project's own shows its text: its address would be asked of the host's site. */
function FileImage({ node: _node, src, alt, ...props }: { node?: unknown } & ImgHTMLAttributes<HTMLImageElement>) {
  if (typeof src === "string" && isOutward(src)) return <img {...props} src={src} alt={alt ?? ""} referrerPolicy="no-referrer" />;
  return alt ? <span className="igni-files-md-alt">{alt}</span> : null;
}

/** One of a `<picture>`'s choices, when every address in it is the web's. */
function FileImageSource({ node: _node, srcSet, ...props }: { node?: unknown } & SourceHTMLAttributes<HTMLSourceElement>) {
  const outward = srcSet?.split(",").every((one) => isOutward(one.trim()));
  return outward ? <source {...props} srcSet={srcSet} /> : null;
}

/** The file's text and what its links do. */
export interface FileMarkdownProps {
  /** The Markdown. */
  text: string;
  /** The folder the file is in, which its links start from. */
  baseDir: string;
  /** Open another file of the project, at `anchor` when the link names one. */
  onOpenFile: (path: string, anchor?: string) => void;
  /** Go to a heading of this file. */
  onAnchor: (anchor: string) => void;
}

/** A Markdown file as the viewer shows it. */
export function FileMarkdown({ text, baseDir, onOpenFile, onAnchor }: FileMarkdownProps) {
  const components = useMemo<Components>(
    () => ({
      pre: MarkdownPre,
      img: FileImage,
      source: FileImageSource,
      a: ({ node: _node, href, target: _target, children, ...props }: { node?: unknown } & AnchorHTMLAttributes<HTMLAnchorElement>) => {
        if (!href) return <a {...props}>{children}</a>;
        if (isOutward(href)) {
          return (
            <a {...props} href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          );
        }
        // The address never reaches the host's page, not even by a middle click: it is not one of its own.
        const [path, anchor] = [resolveProjectPath(baseDir, decoded(href.split(/[?#]/, 1)[0])), href.split("#")[1]];
        return (
          <a
            {...props}
            href="#"
            title={props.title ?? (path || undefined)}
            onClick={(e) => {
              e.preventDefault();
              if (href.startsWith("#")) onAnchor(href);
              else if (path) onOpenFile(path, anchor || undefined);
            }}
          >
            {children}
          </a>
        );
      },
    }),
    [baseDir, onOpenFile, onAnchor],
  );
  return (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={components}>
      {text}
    </ReactMarkdown>
  );
}

