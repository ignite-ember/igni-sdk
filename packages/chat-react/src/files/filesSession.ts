/**
 * What the files screen has open for one transport: the tabs, the shown file,
 * the navigator's folder and search, and how far each file is scrolled. Kept outside the screen,
 * so a panel that closes and opens again shows what was left there. Adapted
 * from igni-app's `useFilesSession`.
 */

import { parentDir } from "./fileModel.js";

/** The open files, and where the navigator is. */
export interface OpenFiles {
  /** Open files, in the order they were opened. */
  tabs: readonly string[];
  /** The file shown; `""` for none. */
  active: string;
  /** The folder the navigator lists; `""` is the top. */
  dir: string;
  /** What the search box holds: a search over every folder. */
  query: string;
}

/** The files open over one transport. */
export class FilesSession {
  /** How far each open file is scrolled. */
  readonly scroll = new Map<string, number>();
  private state: OpenFiles = { tabs: [], active: "", dir: "", query: "" };
  private readonly listeners = new Set<() => void>();

  /** Hear of every change, until the returned function is called. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The state now; the same object until it changes. */
  readonly snapshot = (): OpenFiles => this.state;

  /** Show `path`: in a tab of its own, or in place of the shown file with `alone`. The navigator goes to its folder; a search stays as it was. */
  open(path: string, { alone = false } = {}): void {
    const { tabs } = this.state;
    this.set({
      ...this.state,
      tabs: alone ? [path] : tabs.includes(path) ? tabs : [...tabs, path],
      active: path,
      dir: parentDir(path),
    });
  }

  /** Close a tab; the shown one gives way to its neighbour. */
  close(path: string): void {
    const at = this.state.tabs.indexOf(path);
    if (at < 0) return;
    const tabs = this.state.tabs.filter((tab) => tab !== path);
    const active = this.state.active === path ? (tabs[at] ?? tabs[at - 1] ?? "") : this.state.active;
    this.scroll.delete(path);
    this.set({ ...this.state, tabs, active });
  }

  /** Show an open file, or none. */
  show(path: string): void {
    this.set({ ...this.state, active: path });
  }

  /** List a folder, which ends a search. */
  walk(dir: string): void {
    this.set({ ...this.state, dir, query: "" });
  }

  /** Change what the search box holds. */
  search(query: string): void {
    this.set({ ...this.state, query });
  }

  private set(next: OpenFiles): void {
    this.state = next;
    for (const listener of [...this.listeners]) listener();
  }
}

const sessions = new WeakMap<object, FilesSession>();

/** The files open over `transport`, for as long as the host keeps it. */
export function sessionOf(transport: object): FilesSession {
  let session = sessions.get(transport);
  if (!session) sessions.set(transport, (session = new FilesSession()));
  return session;
}
