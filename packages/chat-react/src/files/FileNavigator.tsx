"use client";
/**
 * The file navigator: one folder at a time, under the way to it, and a search
 * box that finds files in every folder. The arrow keys go from the box to the
 * rows, along them, into a folder and out of it. Adapted from igni-app.
 */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";

import { FileTypeIcon } from "../FileTypeIcon.js";
import { ChevronIcon, CloseIcon, FolderIcon, SearchIcon } from "../Icons.js";
import { EmptyNote, Skeleton } from "../screens/parts.js";
import { baseName, browse, findFiles, isHidden, parentDir, type FileEntry } from "./fileModel.js";
import type { FilesLabels } from "./labels.js";
import type { WorkspaceFiles } from "./transport.js";

/** How many rows are drawn before the person is asked to narrow. */
export const ROW_LIMIT = 300;

const NO_FILES: WorkspaceFiles = { paths: [], total: 0 };

/** The navigator's props. */
export interface FileNavigatorProps {
  /** The project's files; `null` until they were read. */
  files: WorkspaceFiles | null;
  /** Whether the list failed with nothing to show, which the screen says itself. */
  failed: boolean;
  /** The folder listed; `""` is the top. */
  dir: string;
  /** List another. */
  onWalk: (dir: string) => void;
  /** What the search box holds. */
  query: string;
  /** Change it. */
  onQuery: (query: string) => void;
  /** Open a file. */
  onOpen: (path: string) => void;
  /** The shown file, whose row is marked. */
  active: string;
  /** Whether the search box is shown. */
  search: boolean;
  /** The search box, for a shortcut to focus. */
  box: RefObject<HTMLInputElement | null>;
  /** Controls for the whole project, at the end of the folder's line. */
  actions?: ReactNode;
  labels: FilesLabels;
}

/** Every folder from the top to `dir`, both included. */
function stepsTo(dir: string): string[] {
  const names = dir ? dir.split("/") : [];
  return ["", ...names.map((_, i) => names.slice(0, i + 1).join("/"))];
}

/** The project's folders and files, and the search box over them. */
export function FileNavigator(props: FileNavigatorProps) {
  const { files, failed, dir, onWalk, query, onQuery, onOpen, active, search, box, actions, labels } = props;
  const { paths, total, folders } = files ?? NO_FILES;
  const term = query.trim();
  const { rows, capped } = useMemo(() => {
    if (term) return findFiles(paths, term, ROW_LIMIT);
    const all = browse(paths, dir, folders);
    return { rows: all.slice(0, ROW_LIMIT), capped: all.length > ROW_LIMIT };
  }, [paths, term, dir, folders]);

  const list = useRef<HTMLDivElement>(null);
  const way = useRef<HTMLOListElement>(null);
  const walked = useRef<{ way: "forward" | "back"; from: string } | null>(null);
  /** The way the shown folder came, for its slide; a list found by searching just appears. */
  const [entered, setEntered] = useState<"forward" | "back">();
  useEffect(() => {
    if (term) setEntered(undefined);
  }, [term]);
  const buttons = () => Array.from(list.current?.querySelectorAll<HTMLElement>("[data-path]") ?? []);

  // The pressed row is gone with its folder: the keyboard goes to the first row of the next,
  // or, on the way out, to the folder just left. An empty folder has none, so its list takes it.
  useEffect(() => {
    if (way.current) way.current.scrollLeft = way.current.scrollWidth;
    const walk = walked.current;
    walked.current = null;
    if (!walk || !list.current) return;
    list.current.scrollTop = 0;
    const all = buttons();
    const left = walk.way === "back" && all.find((row) => walk.from === row.dataset.path || walk.from.startsWith(`${row.dataset.path}/`));
    if (left) left.focus();
    else (all[0] ?? list.current).focus({ preventScroll: true });
  }, [dir, term]);

  const walk = (to: string) => {
    const way = dir.startsWith(to && `${to}/`) ? "back" : "forward";
    walked.current = { way, from: dir };
    setEntered(way);
    onWalk(to);
  };
  const pick = (entry: FileEntry) => (entry.kind === "dir" ? walk(entry.path) : onOpen(entry.path));

  const onBoxKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && term && rows[0]) {
      e.preventDefault();
      pick(rows[0]);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      buttons()[0]?.focus();
    } else if (e.key === "Escape" && query) {
      // The first Escape empties the box; only the next is the panel's.
      e.preventDefault();
      e.stopPropagation();
      onQuery("");
    }
  };

  const onRowsKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const all = buttons();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") all[Math.min(at + 1, all.length - 1)]?.focus();
    else if (e.key === "ArrowUp") (at > 0 ? all[at - 1] : (box.current ?? all[0]))?.focus();
    else if (e.key === "Home") all[0]?.focus();
    else if (e.key === "End") all[all.length - 1]?.focus();
    else if (e.key === "ArrowRight" && rows[at]?.kind === "dir") walk(rows[at].path);
    else if ((e.key === "ArrowLeft" || e.key === "Backspace") && !term && dir) walk(parentDir(dir));
    else return;
    e.preventDefault();
  };

  const empty = () => {
    if (term) return labels.noMatch;
    return dir ? labels.emptyFolder : labels.noFiles;
  };

  return (
    <nav className="igni-files-nav" aria-label={labels.navigator}>
      {search && (
        <div className="igni-files-search">
          <SearchIcon />
          <input
            ref={box}
            type="search"
            className="igni-files-search-input"
            aria-label={labels.search}
            placeholder={labels.search}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={onBoxKeyDown}
          />
          {query && (
            <button
              type="button"
              className="igni-files-search-clear"
              aria-label={labels.clearSearch}
              title={labels.clearSearch}
              onClick={() => {
                onQuery("");
                box.current?.focus();
              }}
            >
              <CloseIcon size={11} />
            </button>
          )}
        </div>
      )}
      <div className="igni-files-where">
        {term ? (
          <p className="igni-files-found" role="status">
            {files && rows.length > 0 && labels.found(rows.length, capped)}
          </p>
        ) : (
          <ol ref={way} className="igni-files-way" aria-label={labels.folderPath}>
            {stepsTo(dir).map((step) => (
              <li key={step}>
                {step && <ChevronIcon size={9} />}
                <button
                  type="button"
                  className="igni-files-step"
                  aria-current={step === dir ? "location" : undefined}
                  onClick={() => step !== dir && walk(step)}
                >
                  {step ? baseName(step) : labels.top}
                </button>
              </li>
            ))}
          </ol>
        )}
        {actions && <span className="igni-files-actions">{actions}</span>}
      </div>
      <div ref={list} className="igni-files-rows" tabIndex={-1} onKeyDown={onRowsKeyDown}>
        {!files && !failed && <Skeleton label={labels.listing} rows={6} />}
        {files && (
          <ul key={term ? "?" : dir} className="igni-files-list" data-enter={entered}>
            {rows.map((entry) => (
              <li key={`${entry.kind}:${entry.path}`}>
                <button
                  type="button"
                  className="igni-files-row"
                  data-kind={entry.kind}
                  data-path={entry.path}
                  data-hidden={isHidden(entry.name) ? "" : undefined}
                  title={entry.path}
                  aria-current={entry.kind === "file" && entry.path === active ? "true" : undefined}
                  onClick={() => pick(entry)}
                >
                  {entry.kind === "dir" ? <FolderIcon size={14} /> : <FileTypeIcon name={entry.name} size={14} />}
                  <span className="igni-files-row-name">{entry.name}</span>
                  {term && <span className="igni-files-row-dir">{parentDir(entry.path) || labels.top}</span>}
                  {entry.kind === "dir" && <ChevronIcon size={10} />}
                </button>
              </li>
            ))}
          </ul>
        )}
        {files && rows.length === 0 && <EmptyNote>{empty()}</EmptyNote>}
        {total > paths.length ? (
          <p className="igni-files-note">{labels.listCut(paths.length, total)}</p>
        ) : (
          capped && <p className="igni-files-note">{term ? labels.narrow : labels.folderCut}</p>
        )}
      </div>
    </nav>
  );
}
