"use client";
/**
 * The file navigator: one search box that is both a folder browser and a
 * search over the project. Empty, it lists the top; a path with a `/` walks
 * into that folder; a bare word finds files anywhere. Adapted from igni-app.
 */

import { useEffect, useMemo, useRef, type KeyboardEvent, type RefObject } from "react";

import { FileTypeIcon } from "../FileTypeIcon.js";
import { CloseIcon, FolderIcon, LevelUpIcon, SearchIcon } from "../Icons.js";
import { EmptyNote, Skeleton } from "../screens/parts.js";
import { entriesFor, parentDir, readQuery, type FileEntry } from "./fileModel.js";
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
  labels: FilesLabels;
}

/** The project's folders and files, and the search box over them. */
export function FileNavigator({ files, failed, query, onQuery, onOpen, active, search, box, labels }: FileNavigatorProps) {
  const { paths, total, folders } = files ?? NO_FILES;
  const { dir, mode, term } = readQuery(query);
  const { rows, capped } = useMemo(() => entriesFor(paths, query, ROW_LIMIT, folders), [paths, query, folders]);
  const list = useRef<HTMLDivElement>(null);
  const walked = useRef<"forward" | "back" | null>(null);

  // The pressed row is gone with its folder: the keyboard goes to the first row of the next.
  useEffect(() => {
    if (!walked.current) return;
    walked.current = null;
    if (list.current) list.current.scrollTop = 0;
    list.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [dir]);

  const walk = (to: string, way: "forward" | "back") => {
    walked.current = way;
    onQuery(to && `${to}/`);
  };
  const pick = (entry: FileEntry) => (entry.kind === "dir" ? walk(entry.path, "forward") : onOpen(entry.path));

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && rows[0]) {
      e.preventDefault();
      if (rows[0].kind === "dir") onQuery(`${rows[0].path}/`);
      else onOpen(rows[0].path);
    } else if (e.key === "Escape" && query) {
      // The first Escape empties the box; only the next is the panel's.
      e.preventDefault();
      e.stopPropagation();
      onQuery("");
    }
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
            onKeyDown={onKeyDown}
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
      <div ref={list} className="igni-files-rows">
        {!files && !failed && <Skeleton label={labels.listing} rows={6} />}
        {files && (
          <ul key={mode === "find" ? "?" : dir} className="igni-files-list" data-enter={walked.current ?? undefined}>
            {dir && (
              <li>
                <button type="button" className="igni-files-row" data-kind="up" title={dir} onClick={() => walk(parentDir(dir), "back")}>
                  <LevelUpIcon />
                  <span className="igni-files-row-name">{labels.goUp}</span>
                </button>
              </li>
            )}
            {rows.map((entry) => (
              <li key={`${entry.kind}:${entry.path}`}>
                <button
                  type="button"
                  className="igni-files-row"
                  data-kind={entry.kind}
                  data-path={entry.path}
                  title={entry.path}
                  aria-current={entry.kind === "file" && entry.path === active ? "true" : undefined}
                  onClick={() => pick(entry)}
                >
                  {entry.kind === "dir" ? <FolderIcon size={14} /> : <FileTypeIcon name={entry.name} size={14} />}
                  <span className="igni-files-row-name">{entry.name}</span>
                  {mode === "find" && <span className="igni-files-row-dir">{parentDir(entry.path) || labels.top}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {files && rows.length === 0 && <EmptyNote>{empty()}</EmptyNote>}
        {total > paths.length ? (
          <p className="igni-files-note">{labels.listCut(paths.length, total)}</p>
        ) : (
          capped && <p className="igni-files-note">{labels.narrow}</p>
        )}
      </div>
    </nav>
  );
}
