"use client";
/**
 * One file, read-only: Markdown rendered (or as written), text and code
 * highlighted beside line numbers, an image that zooms, a PDF; anything else
 * says so and can be downloaded. Adapted from igni-app.
 */

import { useCallback, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from "react";

import { FileTypeIcon } from "../FileTypeIcon.js";
import { FileMarkdown } from "../markdown/FileMarkdown.js";
import { scrollToAnchor } from "../markdown/headingSlugs.js";
import { FileIcon } from "../Icons.js";
import { Button } from "../page/Button.js";
import { ErrorNote, ScreenState, Skeleton } from "../screens/parts.js";
import { baseName, classify, imageDataUrl, parentDir } from "./fileModel.js";
import { highlightToLines, resolveLanguage } from "./highlight.js";
import { ImageZoomView } from "./ImageZoomView.js";
import type { FilesLabels } from "./labels.js";
import { PdfFrame } from "./PdfFrame.js";
import type { FilesPrefs } from "./useFilesPrefs.js";
import type { ShownFile } from "./useProject.js";

/** The viewer's props. */
export interface FileViewerProps {
  shown: ShownFile;
  prefs: FilesPrefs;
  /** Where each file was scrolled to, kept for when it is shown again. */
  scroll: Map<string, number>;
  /** Open another file of the project: one a link names. */
  onOpen: (path: string) => void;
  /** What stands here while no file is open. */
  resting: string;
  /** The download, for a file that cannot be shown. */
  download: ReactNode;
  /** Read a file that failed once more. */
  onRetry: () => void;
  labels: FilesLabels;
}

/** Past this many columns a wrapped line's rest no longer follows its indent: a narrow panel needs the room. */
const HANG_LIMIT = 16;

/** How far a line is indented, in columns. A line with tabs counts whole tab stops, which keeps the ones after them in place. */
export function hangOf(line: string, tabSize: number): number {
  let at = 0;
  for (const char of line) {
    if (char === "\t") at += tabSize - (at % tabSize);
    else if (char === " ") at++;
    else break;
  }
  const hang = Math.min(at, HANG_LIMIT);
  return line.includes("\t") ? hang - (hang % tabSize) : hang;
}

/** The shown file's contents. */
export function FileViewer({ shown, prefs, scroll, onOpen, resting, download, onRetry, labels }: FileViewerProps) {
  const path = shown.state === "none" ? "" : shown.path;
  const text = shown.state === "text" ? shown.file.contents : null;
  const language = shown.state === "text" ? (shown.file.language ?? "") : "";
  const rendered = text !== null && prefs.renderMarkdown && classify(path) === "markdown";
  const lines = useMemo(() => {
    if (text === null || rendered) return [];
    return highlightToLines(text, resolveLanguage(path, language));
  }, [text, rendered, path, language]);

  // A long line's rest starts under its own text, not at the edge.
  const hangs = useMemo(
    () => (text === null || rendered || !prefs.wordWrap ? [] : text.split(/\r?\n/).map((line) => hangOf(line, prefs.tabSize))),
    [text, rendered, prefs.wordWrap, prefs.tabSize],
  );

  // One box scrolls whichever file is shown: each goes back to where it was,
  // or to the heading that the link which opened it names.
  const pane = useRef<HTMLDivElement>(null);
  const wanted = useRef<{ path: string; anchor: string } | null>(null);
  useLayoutEffect(() => {
    if (!pane.current || text === null) return;
    const anchor = wanted.current?.path === path ? wanted.current.anchor : "";
    wanted.current = null;
    if (!scrollToAnchor(pane.current, anchor)) pane.current.scrollTop = scroll.get(path) ?? 0;
  }, [path, text, rendered, scroll]);

  const onAnchor = useCallback((anchor: string) => void scrollToAnchor(pane.current, anchor), []);
  const onOpenFile = useCallback(
    (target: string, anchor?: string) => {
      if (target === path) return void scrollToAnchor(pane.current, anchor ?? "");
      wanted.current = anchor ? { path: target, anchor } : null;
      onOpen(target);
    },
    [path, onOpen],
  );

  const name = baseName(path);
  const card = (
    <ScreenState icon={<FileTypeIcon name={name} size={30} />} title={labels.noPreview}>
      {download && (
        <>
          <p>{labels.noPreviewHint}</p>
          {download}
        </>
      )}
    </ScreenState>
  );

  if (shown.state === "none") {
    return (
      <ScreenState icon={<FileIcon size={28} />}>{resting}</ScreenState>
    );
  }
  if (shown.state === "loading") {
    return (
      <div className="igni-files-loading">
        <Skeleton label={labels.reading(name)} rows={6} />
      </div>
    );
  }
  if (shown.state === "failed") {
    return (
      <ScreenState>
        <ErrorNote>{shown.message}</ErrorNote>
        <Button size="sm" onClick={onRetry}>
          {labels.tryAgain}
        </Button>
      </ScreenState>
    );
  }
  if (shown.state === "binary") return card;
  if (shown.state === "bytes") {
    const { data, mediaType } = shown.bytes;
    if (classify(path) === "pdf") return <PdfFrame data={data} title={name} fallback={card} />;
    return <ImageZoomView key={path} src={imageDataUrl(path, mediaType, data)} alt={name} labels={labels} />;
  }

  const box = { ref: pane, onScroll: () => void (pane.current && scroll.set(path, pane.current.scrollTop)) };
  if (rendered) {
    return (
      <div {...box} className="igni-files-md" role="group" aria-label={name} tabIndex={0}>
        <div className="igni-files-md-body">
          <FileMarkdown text={shown.file.contents} baseDir={parentDir(path)} onOpenFile={onOpenFile} onAnchor={onAnchor} />
        </div>
      </div>
    );
  }
  return (
    <div
      {...box}
      className="igni-files-code"
      role="group"
      aria-label={name}
      tabIndex={0}
      data-wrap={prefs.wordWrap ? "on" : "off"}
      style={{ tabSize: prefs.tabSize } as CSSProperties}
    >
      {lines.map((html, i) => (
        <div key={i} className="igni-files-line">
          <span className="igni-files-line-no" aria-hidden="true">
            {i + 1}
          </span>
          {/* highlight.js escaped the file's text; the only markup is its own token spans. */}
          <code
            className="igni-files-line-text"
            style={hangs[i] ? { paddingLeft: `${hangs[i]}ch`, textIndent: `-${hangs[i]}ch` } : undefined}
            dangerouslySetInnerHTML={{ __html: html || "<br>" }}
          />
        </div>
      ))}
    </div>
  );
}
