"use client";
/**
 * The files screen: the project's files, read-only. A navigator that browses
 * and searches, the open files as tabs, and the shown one beside it; in the
 * narrow form, the navigator or one file with a way back. A file can be
 * downloaded, and one can be sent to the session. Whether files are open here
 * is igni's to say. Adapted from igni-app's files dock.
 */

import { useCallback, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";

import { FileTypeIcon } from "../FileTypeIcon.js";
import { DownloadIcon, ListTreeIcon, UploadIcon } from "../Icons.js";
import { Button } from "../page/Button.js";
import { ClosableTabs, tabId } from "../screens/ClosableTabs.js";
import { BackButton, ErrorNote, messageOf, RefreshButton, Skeleton } from "../screens/parts.js";
import { ScreenFrame, type ScreenLook } from "../screens/ScreenFrame.js";
import { useWorkspaceAccess } from "../screens/useWorkspaceAccess.js";
import { saveBytes } from "./bytes.js";
import { baseName, classify } from "./fileModel.js";
import { FileNavigator } from "./FileNavigator.js";
import { sessionOf } from "./filesSession.js";
import { FileViewer } from "./FileViewer.js";
import { FILES_LABELS, type FilesLabels } from "./labels.js";
import type { FilesTransport } from "./transport.js";
import { DEFAULT_PREFS, useFilesPrefs } from "./useFilesPrefs.js";
import { useFreshSignals, useProjectList, useShownFile } from "./useProject.js";
import { ViewOptions } from "./ViewOptions.js";

export { saveBytes };

/** Which parts of the files screen a host shows. */
export interface FilesFeatures {
  /** Several files open at once, as tabs; without it a file opens in place of the last. */
  tabs: boolean;
  /** The search box. */
  search: boolean;
  /** Saving a file. */
  download: boolean;
  /** Sending one, where the transport can. */
  upload: boolean;
  /** The button that reads everything again. */
  refresh: boolean;
  /** Hiding the navigator, and the menu of ways to show a file. */
  options: boolean;
}

/** The files screen's props: its transport, what it offers, its text and its look. */
export interface FilesProps extends ScreenLook {
  /** The way to igni's file RPCs, through the host's backend. Keep it the same object between renders. */
  transport: FilesTransport;
  /** No Upload, even when the transport can. */
  readOnly?: boolean;
  /** Told of each upload, with where igni stored it. */
  onUploaded?: (path: string) => void;
  /** The screen's heading; "Files" by default. */
  title?: string;
  /** Parts to leave out; every one is shown unless set to `false`. */
  features?: Partial<FilesFeatures>;
  /** Text to replace. */
  labels?: Partial<FilesLabels>;
}

/** The project's files: browse, search, read, download, and upload unless read-only. */
export function Files({ transport, readOnly = false, onUploaded, title, features, labels, ...look }: FilesProps) {
  const words = { ...FILES_LABELS, ...labels };
  const has = (part: keyof FilesFeatures) => features?.[part] !== false;
  const [access, askAgain] = useWorkspaceAccess(transport, "files");
  const allowed = access.state === "open";

  const session = sessionOf(transport);
  const { tabs, active, query } = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const project = useProjectList(transport, allowed);
  const [shown, reread] = useShownFile(transport, allowed ? active : "");
  const [kept, setPrefs] = useFilesPrefs();
  // Without its controls the navigator could not be brought back.
  const prefs = has("options") ? kept : { ...kept, treeOpen: DEFAULT_PREFS.treeOpen };

  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [uploading, setUploading] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();

  const refresh = () => {
    void project.reload();
    reread();
  };
  useFreshSignals(transport, allowed, refresh);

  // Where the keyboard goes once the narrow form changed sides: to Back, or to the row of the file left.
  // As the change is drawn: a later effect of an earlier render would use it up too soon.
  const focusNext = useRef<"viewer" | "finder" | { row: string } | null>(null);
  useLayoutEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    if (next === "viewer") root.current?.querySelector<HTMLElement>(".igni-screen-back")?.focus();
    else if (next) {
      const rows = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-path]") ?? []);
      const row = next === "finder" ? null : rows.find((el) => el.dataset.path === next.row);
      (row ?? box.current)?.focus();
    }
  });

  // The narrow form slides between its two sides, but not as it first appears.
  const began = useRef(active !== "");
  const moved = useRef(false);
  if (began.current !== (active !== "")) moved.current = true;

  const alone = !has("tabs");
  const open = useCallback(
    (path: string, compact: boolean) => {
      if (compact) focusNext.current = "viewer";
      session.open(path, { alone, reveal: !compact });
    },
    [session, alone],
  );
  const openWide = useCallback((path: string) => open(path, false), [open]);
  const openNarrow = useCallback((path: string) => open(path, true), [open]);

  const toFinder = (compact: boolean) => {
    if (!has("search")) return;
    focusNext.current = "finder";
    if (compact) session.show("");
    else setPrefs({ treeOpen: true });
    // Already in view, neither of them draws anything again.
    box.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent, compact: boolean) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === "p" && !e.shiftKey && has("search")) toFinder(compact);
    else if (key === "y" && e.shiftKey && !compact && has("options")) setPrefs({ treeOpen: !prefs.treeOpen });
    else return;
    e.preventDefault();
  };

  const download = async (path: string) => {
    setError("");
    try {
      saveBytes(baseName(path), await transport.readBytes(path));
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const upload = async (list: FileList | null) => {
    if (!list || !transport.upload) return;
    const failures: string[] = [];
    setError("");
    for (const file of Array.from(list)) {
      setUploading(file.name);
      try {
        const stored = await transport.upload(file);
        setNote(words.uploaded(file.name));
        onUploaded?.(stored.path);
      } catch (e) {
        failures.push(`${file.name}: ${messageOf(e)}`);
      }
    }
    setUploading(null);
    if (picker.current) picker.current.value = "";
    await project.reload();
    if (failures.length > 0) setError(failures.join("; "));
  };

  const actions = allowed && (
    <>
      {has("refresh") && (
        <RefreshButton
          label={words.refresh}
          onClick={() => {
            setError("");
            refresh();
          }}
        />
      )}
      {has("upload") && !readOnly && transport.upload && (
        <>
          <Button variant="primary" size="sm" icon={<UploadIcon size={14} />} disabled={uploading !== null} onClick={() => picker.current?.click()}>
            {words.upload}
          </Button>
          <input ref={picker} type="file" multiple hidden aria-label={words.uploadPicker} onChange={(e) => void upload(e.target.files)} />
        </>
      )}
    </>
  );

  const failure = error || project.error;
  const notes = (failure || uploading || note) && (
    <div className="igni-files-notes">
      {failure && <ErrorNote>{failure}</ErrorNote>}
      {uploading && (
        <div className="igni-upload" role="progressbar" aria-label={words.uploading(uploading)}>
          <span className="igni-screen-note">{words.uploading(uploading)}</span>
          <span className="igni-upload-track" aria-hidden="true">
            <span className="igni-upload-bar" />
          </span>
        </div>
      )}
      {note && !uploading && (
        <p className="igni-screen-note" role="status">
          {note}
        </p>
      )}
    </div>
  );

  const navigator = (compact: boolean) => (
    <FileNavigator
      files={project.files}
      failed={project.error !== ""}
      query={query}
      onQuery={(next) => session.search(next)}
      onOpen={compact ? openNarrow : openWide}
      active={active}
      search={has("search")}
      box={box}
      labels={words}
    />
  );

  const subhead = (compact: boolean) => (
    <div className="igni-files-subhead">
      {compact && (
        <BackButton
          label={words.back}
          onClick={() => {
            focusNext.current = { row: active };
            session.show("");
          }}
        />
      )}
      <h3 className="igni-files-name" title={active || undefined}>
        {baseName(active)}
      </h3>
      {active && !compact && <span className="igni-files-readonly">{words.readOnly}</span>}
      {classify(active) === "markdown" && (
        <Button variant="secondary" size="sm" onClick={() => setPrefs({ renderMarkdown: !prefs.renderMarkdown })}>
          {prefs.renderMarkdown ? words.source : words.preview}
        </Button>
      )}
      {active && has("download") && (
        <Button
          variant="icon"
          className="igni-screen-icon-button"
          label={words.download}
          icon={<DownloadIcon />}
          onClick={() => void download(active)}
        />
      )}
      {has("options") && (
        <>
          {!compact && (
            <Button
              variant="icon"
              className="igni-screen-icon-button"
              label={prefs.treeOpen ? words.hideTree : words.showTree}
              aria-pressed={prefs.treeOpen}
              active={prefs.treeOpen}
              icon={<ListTreeIcon />}
              onClick={() => setPrefs({ treeOpen: !prefs.treeOpen })}
            />
          )}
          <ViewOptions
            prefs={prefs}
            onChange={setPrefs}
            onGoToFile={has("search") ? () => toFinder(compact) : undefined}
            onRoot={() => {
              session.search("");
              focusNext.current = "finder";
              if (compact) session.show("");
              else setPrefs({ treeOpen: true });
            }}
            tree={!compact}
            labels={words}
          />
        </>
      )}
    </div>
  );

  const viewer = (compact: boolean) => {
    const tabbed = has("tabs") && active !== "" && (!compact || tabs.length > 1);
    return (
      <article
        id={`${id}-panel`}
        className="igni-files-view"
        role={tabbed ? "tabpanel" : undefined}
        aria-labelledby={tabbed ? tabId(id, active) : undefined}
        aria-label={tabbed ? undefined : baseName(active) || words.title}
      >
        <FileViewer
          shown={shown}
          prefs={prefs}
          scroll={session.scroll}
          onOpen={compact ? openNarrow : openWide}
          resting={project.files?.paths.length === 0 ? words.noFiles : words.pickFile}
          download={
            has("download") && (
              <Button size="sm" icon={<DownloadIcon size={14} />} onClick={() => void download(active)}>
                {words.download}
              </Button>
            )
          }
          labels={words}
        />
      </article>
    );
  };

  const row = (compact: boolean) =>
    has("tabs") &&
    tabs.length > (compact ? 1 : 0) && (
      <ClosableTabs
        tabs={tabs.map((path) => ({ key: path, label: baseName(path), title: path, icon: <FileTypeIcon name={baseName(path)} size={13} /> }))}
        value={active || null}
        label={words.openFiles}
        closeLabel={words.closeTab}
        id={id}
        onChange={(path) => session.show(path)}
        onClose={(path) => {
          if (compact && tabs.length === 1) focusNext.current = { row: path };
          session.close(path);
        }}
      />
    );

  const body = (compact: boolean) => {
    if (access.state === "closed") return <p className="igni-files-state">{words.notAvailable}</p>;
    if (access.state === "failed") {
      return (
        <div className="igni-files-state">
          <ErrorNote>{access.message}</ErrorNote>
          <Button size="sm" onClick={askAgain}>
            {words.tryAgain}
          </Button>
        </div>
      );
    }
    if (access.state === "asking") {
      return (
        <div className="igni-files-loading">
          <Skeleton label={words.listing} rows={5} />
        </div>
      );
    }
    if (compact) {
      return (
        <>
          {row(true)}
          {notes}
          <div key={active ? "file" : "list"} className="igni-files-side" data-enter={moved.current ? (active ? "forward" : "back") : undefined}>
            {active ? (
              <>
                {subhead(true)}
                {viewer(true)}
              </>
            ) : (
              navigator(true)
            )}
          </div>
        </>
      );
    }
    return (
      <>
        {row(false)}
        {subhead(false)}
        {notes}
        <div className="igni-files-layout" data-side={prefs.treeSide}>
          {viewer(false)}
          {prefs.treeOpen && navigator(false)}
        </div>
      </>
    );
  };

  return (
    <ScreenFrame
      title={title ?? words.title}
      {...look}
      className={["igni-files", look.className].filter(Boolean).join(" ")}
      actions={actions}
    >
      {(compact) => (
        <div ref={root} className="igni-files-body" onKeyDown={(e) => onKeyDown(e, compact)}>
          {body(compact)}
        </div>
      )}
    </ScreenFrame>
  );
}
