"use client";
/**
 * The files screen: the project's files, read-only. A navigator that browses
 * and searches, the open files as tabs in the header, and the shown one beside
 * it; in the narrow form, the navigator or one file with a way back. A file
 * can be copied and downloaded, and files can be sent to the session, picked
 * or dropped. Whether files are open here
 * is igni's to say. Adapted from igni-app's files dock.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent } from "react";

import { CopyButton } from "../CopyButton.js";
import { FileTypeIcon } from "../FileTypeIcon.js";
import { CloseIcon, DownloadIcon, FolderIcon, ListTreeIcon, UploadIcon } from "../Icons.js";
import { Button } from "../page/Button.js";
import { ClosableTabs, tabId } from "../screens/ClosableTabs.js";
import { ErrorNote, ScreenState, messageOf, RefreshButton, Skeleton } from "../screens/parts.js";
import { ScreenFrame, type ScreenLook } from "../screens/ScreenFrame.js";
import { useWorkspaceAccess } from "../screens/useWorkspaceAccess.js";
import { saveBytes } from "./bytes.js";
import { baseName, classify, parentDir } from "./fileModel.js";
import { FileNavigator } from "./FileNavigator.js";
import { sessionOf } from "./filesSession.js";
import { FileViewer } from "./FileViewer.js";
import { FILES_LABELS, type FilesLabels } from "./labels.js";
import type { FilesTransport } from "./transport.js";
import { DEFAULT_PREFS, useFilesPrefs } from "./useFilesPrefs.js";
import { useFreshSignals, useProjectList, useShownFile } from "./useProject.js";
import { ViewOptions, type FileAction } from "./ViewOptions.js";

export { saveBytes };

/** How long the word of something done stays. */
const NOTE_MS = 4000;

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
  const { tabs, active, dir, query } = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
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
  const article = useRef<HTMLElement>(null);
  const heading = title ?? words.title;
  const id = useId();

  const refresh = () => {
    void project.reload();
    reread();
  };
  useFreshSignals(transport, allowed, refresh);

  useEffect(() => {
    if (!note) return;
    const gone = window.setTimeout(() => setNote(""), NOTE_MS);
    return () => window.clearTimeout(gone);
  }, [note]);

  // Where the keyboard goes once the narrow form changed sides: to the file, or to the row of the file left.
  // As the change is drawn: a later effect of an earlier render would use it up too soon.
  const focusNext = useRef<"viewer" | "finder" | { row: string } | null>(null);
  useLayoutEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    if (next === "viewer") article.current?.focus();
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
      session.open(path, { alone });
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

  const sends = allowed && has("upload") && !readOnly && Boolean(transport.upload);
  const upload = async (list: FileList | null) => {
    if (!list || list.length === 0 || !transport.upload || uploading !== null) return;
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

  // Over the screen, not each thing in it: leaving one for another is not leaving.
  const [dropping, setDropping] = useState(false);
  const carries = (e: DragEvent) => sends && e.dataTransfer.types.includes("Files");
  const drop = {
    onDragOver: (e: DragEvent) => {
      if (!carries(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setDropping(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
    },
    onDrop: (e: DragEvent) => {
      setDropping(false);
      if (!carries(e)) return;
      e.preventDefault();
      e.stopPropagation();
      void upload(e.dataTransfer.files);
    },
  };

  const listActions = (has("refresh") || sends) && (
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
      {sends && (
        <>
          <Button
            variant="icon"
            className="igni-screen-icon-button"
            label={words.upload}
            icon={<UploadIcon size={15} />}
            disabled={uploading !== null}
            onClick={() => picker.current?.click()}
          />
          <input ref={picker} type="file" multiple hidden aria-label={words.uploadPicker} onChange={(e) => void upload(e.target.files)} />
        </>
      )}
    </>
  );

  const notices = (
    <>
      {project.error && (
        <div className="igni-files-notice">
          <ErrorNote>{project.error}</ErrorNote>
          <Button size="sm" onClick={refresh}>
            {words.tryAgain}
          </Button>
        </div>
      )}
      {error && (
        <div className="igni-files-notice">
          <ErrorNote>{error}</ErrorNote>
          <Button
            variant="icon"
            className="igni-screen-icon-button"
            label={words.dismiss}
            icon={<CloseIcon size={12} />}
            onClick={() => setError("")}
          />
        </div>
      )}
      {uploading !== null && (
        <div className="igni-files-notice igni-upload" role="progressbar" aria-label={words.uploading(uploading)}>
          <span>{words.uploading(uploading)}</span>
          <span className="igni-upload-track" aria-hidden="true">
            <span className="igni-upload-bar" />
          </span>
        </div>
      )}
      {note && uploading === null && (
        <p className="igni-files-notice" role="status">
          {note}
        </p>
      )}
    </>
  );

  const navigator = (compact: boolean) => (
    <FileNavigator
      files={project.files}
      failed={project.error !== ""}
      dir={dir}
      onWalk={(to) => session.walk(to)}
      query={query}
      onQuery={(next) => session.search(next)}
      onOpen={compact ? openNarrow : openWide}
      active={active}
      search={has("search")}
      box={box}
      actions={listActions}
      labels={words}
    />
  );

  const contents = shown.state === "text" ? shown.file.contents : null;
  const markdown = contents !== null && classify(active) === "markdown";
  const toggleSource = () => setPrefs({ renderMarkdown: !prefs.renderMarkdown });
  const sourceName = prefs.renderMarkdown ? words.source : words.preview;
  const copy = async (text: string) => {
    try {
      await window.navigator.clipboard.writeText(text);
      setNote(words.copied);
    } catch (e) {
      setError(messageOf(e));
    }
  };

  /** The open file's actions as the menu lists them; beside the wide form's buttons only the path is left. */
  const fileActions = (compact: boolean): FileAction[] => {
    if (!active) return [];
    const path = { name: words.copyPath, act: () => void copy(active) };
    if (!compact) return [path];
    return [
      ...(markdown ? [{ name: sourceName, act: toggleSource }] : []),
      ...(contents === null ? [] : [{ name: words.copyContents, act: () => void copy(contents) }]),
      path,
      ...(has("download") ? [{ name: words.download, act: () => void download(active) }] : []),
    ];
  };

  const options = (compact: boolean) =>
    has("options") && (
      <ViewOptions
        prefs={prefs}
        onChange={setPrefs}
        onGoToFile={has("search") ? () => toFinder(compact) : undefined}
        onRoot={() => {
          session.walk("");
          focusNext.current = "finder";
          if (compact) session.show("");
          else setPrefs({ treeOpen: true });
        }}
        tree={!compact}
        file={fileActions(compact)}
        labels={words}
      />
    );

  const actions = (compact: boolean) => {
    if (!allowed || (compact && !active)) return null;
    // Without the menu, the narrow form keeps the buttons.
    if (compact && has("options")) return options(true);
    return (
      <>
        {markdown && (
          <Button variant="secondary" size="sm" onClick={toggleSource}>
            {sourceName}
          </Button>
        )}
        {contents !== null && <CopyButton className="igni-screen-icon-button" text={contents} idleLabel={words.copyContents} />}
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
        {options(false)}
      </>
    );
  };

  const nested = (compact: boolean) =>
    compact && allowed && active
      ? {
          title: baseName(active),
          subtitle: parentDir(active) || undefined,
          backLabel: words.back(heading),
          onBack: () => {
            focusNext.current = { row: active };
            session.show("");
          },
        }
      : null;

  const viewer = (compact: boolean) => {
    const tabbed = has("tabs") && active !== "" && !compact;
    return (
      <article
        ref={article}
        id={`${id}-panel`}
        className="igni-files-view"
        role={tabbed ? "tabpanel" : undefined}
        aria-labelledby={tabbed ? tabId(id, active) : undefined}
        aria-label={tabbed ? undefined : baseName(active) || heading}
        tabIndex={-1}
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
          onRetry={reread}
          labels={words}
        />
      </article>
    );
  };

  // Two files of one name are told apart by their folders.
  const names = tabs.map(baseName);
  const row = (compact: boolean) =>
    allowed &&
    !compact &&
    has("tabs") &&
    tabs.length > 0 && (
      <ClosableTabs
        tabs={tabs.map((path, at) => ({
          key: path,
          label: names[at],
          title: path,
          note: names.indexOf(names[at]) === names.lastIndexOf(names[at]) ? undefined : baseName(parentDir(path)) || words.top,
          icon: <FileTypeIcon name={names[at]} size={13} />,
        }))}
        value={active || null}
        label={words.openFiles}
        closeLabel={words.closeTab}
        id={id}
        onChange={(path) => session.show(path)}
        onClose={(path) => session.close(path)}
      />
    );

  const body = (compact: boolean) => {
    if (access.state === "closed") {
      return (
        <ScreenState icon={<FolderIcon size={28} />} title={words.notAvailable}>
          {words.notAvailableHint}
        </ScreenState>
      );
    }
    if (access.state === "failed") {
      return (
        <ScreenState>
          <ErrorNote>{access.message}</ErrorNote>
          <Button size="sm" onClick={askAgain}>
            {words.tryAgain}
          </Button>
        </ScreenState>
      );
    }
    if (access.state === "asking") {
      return (
        <div className="igni-files-loading">
          <Skeleton label={words.listing} rows={5} />
        </div>
      );
    }
    return (
      <>
        {compact ? (
          <div key={active ? "file" : "list"} className="igni-files-side" data-enter={moved.current ? (active ? "forward" : "back") : undefined}>
            {active ? viewer(true) : navigator(true)}
          </div>
        ) : (
          <div className="igni-files-layout" data-side={prefs.treeSide}>
            {viewer(false)}
            {prefs.treeOpen && navigator(false)}
          </div>
        )}
        {notices}
        {dropping && (
          <div className="igni-files-drop" aria-hidden="true">
            <UploadIcon size={22} />
            {words.drop}
          </div>
        )}
      </>
    );
  };

  return (
    <ScreenFrame
      title={heading}
      {...look}
      className={["igni-files", look.className].filter(Boolean).join(" ")}
      tabs={row}
      nested={nested}
      actions={actions}
      onKeyDown={onKeyDown}
    >
      {(compact) => (
        <div ref={root} className="igni-files-body" {...drop}>
          {body(compact)}
        </div>
      )}
    </ScreenFrame>
  );
}
