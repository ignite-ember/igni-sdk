"use client";
/** The menu of ways to show a file: what to do with it, where to go, the navigator and its side, line breaks and tab width. */

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { CheckIcon, SlidersIcon } from "../Icons.js";
import { Button } from "../page/Button.js";
import { isApple } from "../screens/platform.js";
import type { FilesLabels } from "./labels.js";
import { TAB_SIZES, type FilesPrefs } from "./useFilesPrefs.js";

/** The menu's props. */
export interface ViewOptionsProps {
  prefs: FilesPrefs;
  onChange: (change: Partial<FilesPrefs>) => void;
  /** Puts the cursor in the search box; left out where there is none. */
  onGoToFile?: () => void;
  /** Shows the top folder. */
  onRoot: () => void;
  /** Whether the navigator is beside the file, and so can be hidden and moved. */
  tree: boolean;
  /** What can be done with the open file, first in the menu. */
  file?: readonly FileAction[];
  labels: FilesLabels;
}

/** Something to do with the open file. */
export interface FileAction {
  /** What it does. */
  name: string;
  act: () => void;
}

interface Item extends FileAction {
  /** Its keys. */
  hint?: string;
  /** What is chosen now. */
  value?: string;
  /** A switch, and whether it is on. */
  checked?: boolean;
  /** A setting: the menu stays open to show it change. */
  stays?: boolean;
}

/** The "View options" button and its menu. */
export function ViewOptions({ prefs, onChange, onGoToFile, onRoot, tree, file = [], labels }: ViewOptionsProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const items = () => Array.from(box.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? []);

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const back = () => {
    setOpen(false);
    box.current?.querySelector("button")?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") all[(at + 1) % all.length]?.focus();
    else if (e.key === "ArrowUp") all[(at - 1 + all.length) % all.length]?.focus();
    else if (e.key === "Home") all[0]?.focus();
    else if (e.key === "End") all[all.length - 1]?.focus();
    else if (e.key === "Escape") {
      // Only the menu closes, not the panel around it.
      e.stopPropagation();
      back();
    } else {
      if (e.key === "Tab") back();
      return;
    }
    e.preventDefault();
  };

  const [cmd, shift] = isApple() ? ["⌘", "⇧⌘"] : ["Ctrl+", "Ctrl+Shift+"];
  const right = prefs.treeSide === "right";
  const nextSize = TAB_SIZES[(TAB_SIZES.indexOf(prefs.tabSize) + 1) % TAB_SIZES.length];
  const treeItems: Item[] = [
    { name: prefs.treeOpen ? labels.hideTree : labels.showTree, hint: `${shift}Y`, act: () => onChange({ treeOpen: !prefs.treeOpen }) },
    {
      name: labels.treeSide,
      value: right ? labels.right : labels.left,
      stays: true,
      act: () => onChange({ treeSide: right ? "left" : "right" }),
    },
  ];
  const groups: Item[][] = [
    [...file],
    [
      ...(onGoToFile ? [{ name: labels.goToFile, hint: `${cmd}P`, act: onGoToFile }] : []),
      { name: labels.projectRoot, act: onRoot },
      ...(tree ? treeItems : []),
    ],
    [
      { name: labels.wordWrap, checked: prefs.wordWrap, stays: true, act: () => onChange({ wordWrap: !prefs.wordWrap }) },
      { name: labels.tabSize, value: String(prefs.tabSize), stays: true, act: () => onChange({ tabSize: nextSize }) },
    ],
  ].filter((group) => group.length > 0);

  const press = (item: Item) => {
    // Closed first: what it opens may take the focus after.
    if (!item.stays) back();
    item.act();
  };

  return (
    <span ref={box} className="igni-files-options">
      <Button
        variant="icon"
        label={labels.viewOptions}
        className="igni-screen-icon-button"
        icon={<SlidersIcon />}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <div id={id} className="igni-files-menu" role="menu" aria-label={labels.viewOptions} onKeyDown={onKeyDown}>
          {groups.map((group, i) => (
            <div key={i} role="group" className="igni-files-menu-group">
              {group.map((item) => (
                <button
                  key={item.name}
                  type="button"
                  role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                  aria-checked={item.checked}
                  tabIndex={-1}
                  className="igni-files-menu-item"
                  onClick={() => press(item)}
                >
                  <span>{item.name}</span>
                  {item.hint && <kbd aria-hidden="true">{item.hint}</kbd>}
                  {item.value && <span className="igni-files-menu-value">{item.value}</span>}
                  {item.checked && <CheckIcon size={12} />}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </span>
  );
}
