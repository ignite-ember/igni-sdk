"use client";
/** How a person likes files shown, kept in their browser. A default stands in wherever it cannot be read. */

import { useCallback, useEffect, useState } from "react";

/** The tab sizes to pick from. */
export const TAB_SIZES = [2, 4, 8] as const;

/** Where the preferences are kept. */
export const PREFS_KEY = "igni-chat-react:files";

/** How files are shown. */
export interface FilesPrefs {
  /** Long lines are broken rather than scrolled to. */
  wordWrap: boolean;
  /** How wide a tab character is. */
  tabSize: (typeof TAB_SIZES)[number];
  /** The navigator is shown beside the file. */
  treeOpen: boolean;
  /** The side it is on. */
  treeSide: "left" | "right";
  /** A Markdown file is shown rendered. */
  renderMarkdown: boolean;
}

/** What a person who chose nothing gets. */
export const DEFAULT_PREFS: Readonly<FilesPrefs> = Object.freeze({
  wordWrap: true,
  tabSize: 4,
  treeOpen: true,
  treeSide: "right",
  renderMarkdown: true,
});

/** The stored preferences, each checked: storage may hold anything. */
export function readPrefs(): FilesPrefs {
  let kept: Partial<Record<keyof FilesPrefs, unknown>> | null = null;
  try {
    kept = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null");
  } catch {
    // Not readable: the defaults stand.
  }
  const flag = (key: "wordWrap" | "treeOpen" | "renderMarkdown") => {
    const value = kept?.[key];
    return typeof value === "boolean" ? value : DEFAULT_PREFS[key];
  };
  return {
    wordWrap: flag("wordWrap"),
    tabSize: TAB_SIZES.find((size) => size === kept?.tabSize) ?? DEFAULT_PREFS.tabSize,
    treeOpen: flag("treeOpen"),
    treeSide: kept?.treeSide === "left" ? "left" : DEFAULT_PREFS.treeSide,
    renderMarkdown: flag("renderMarkdown"),
  };
}

/** The preferences and their setter; read after the first render, so a server draws the same page. */
export function useFilesPrefs(): [FilesPrefs, (change: Partial<FilesPrefs>) => void] {
  const [prefs, setPrefs] = useState<FilesPrefs>(DEFAULT_PREFS);
  useEffect(() => setPrefs(readPrefs()), []);
  const change = useCallback((part: Partial<FilesPrefs>) => {
    setPrefs((was) => ({ ...was, ...part }));
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ ...readPrefs(), ...part }));
    } catch {
      // Not kept: it holds for as long as the screen is shown.
    }
  }, []);
  return [prefs, change];
}
