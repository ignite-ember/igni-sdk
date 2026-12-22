"use client";
/**
 * The session's permission mode, as a chip under the composer that opens a
 * small menu: Ask and Strict, and Auto, Plan or Accept edits when the host
 * offers them. A mode the host offers that igni's policy refuses is listed but
 * cannot be picked; a refusal is said inline. Adapted from igni-app's
 * `ModeChip`; the words never name an organisation.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { CheckIcon, ChevronIcon } from "./Icons.js";
import { lockedOut, lockedText, modeLabel, pickable, type ModeLabels, type ModeState, type PickableMode } from "./modes.js";

/** The switcher's props: igni's mode state, the modes the host offers, and what picking does. */
export interface ModeSwitchProps {
  /** Where the mode stands, as igni says; `null` while it is read. */
  state: ModeState | null;
  /** The mode shown when the host holds it (`<Chat mode>`); else `state.mode`. */
  mode?: string;
  /** The modes the host offers; left out, Ask and Strict. */
  allowedModes?: readonly string[];
  /** The host's words for a locked mode. */
  labels?: ModeLabels;
  /** Pick a mode; the menu closes at once, and a refusal comes back in `refusal`. */
  onPick: (mode: PickableMode) => void;
  /** Why the last change was refused, said under the chip; "" for none. */
  refusal?: string;
  /** Busy while a change is on its way. */
  busy?: boolean;
}

/** The mode chip and its menu. */
export function ModeSwitch({ state, mode, allowedModes, labels, onPick, refusal = "", busy = false }: ModeSwitchProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const refusalId = useId();
  const current = mode ?? state?.mode ?? "";
  const choices = pickable(state, allowedModes);
  const locked = lockedOut(state, allowedModes);
  const lock = lockedText(labels);

  useEffect(() => {
    if (!open) return;
    const active = menu.current?.querySelector<HTMLElement>('[aria-checked="true"]:not([aria-disabled="true"])');
    (active ?? menu.current?.querySelector<HTMLElement>('[role="menuitemradio"]:not([aria-disabled="true"])'))?.focus();
    const away = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]:not([aria-disabled="true"])') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === "ArrowDown") next = (at + 1) % items.length;
    else if (e.key === "ArrowUp") next = (at - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else if (e.key === "Escape") {
      // The menu closes; the panel around the chat stays open.
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    } else if (e.key === "Tab") {
      close(false);
      return;
    }
    if (next < 0 || !items.length) return;
    e.preventDefault();
    items[next]?.focus();
  };

  const pick = (value: PickableMode) => {
    close(true);
    if (value !== current) onPick(value);
  };

  if (!state && !mode) return null;
  return (
    <div className="igni-mode">
      <button
        ref={button}
        type="button"
        className="igni-mode-chip"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-describedby={refusal ? refusalId : undefined}
        aria-label={`Permission mode: ${modeLabel(current)}`}
        aria-busy={busy || undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{modeLabel(current)}</span>
        <ChevronIcon size={9} up={!open} down={open} />
      </button>
      {open && (
        <div ref={menu} id={menuId} className="igni-mode-menu" role="menu" aria-label="Permission mode" onKeyDown={onMenuKey}>
          {choices.map((o) => (
            <button
              key={o.value}
              type="button"
              role="menuitemradio"
              aria-checked={o.value === current}
              className="igni-mode-item"
              onClick={() => pick(o.value)}
            >
              <span className="igni-mode-check" aria-hidden="true">
                {o.value === current && <CheckIcon size={12} />}
              </span>
              <span className="igni-mode-text">
                <span className="igni-mode-name">{o.label}</span>
                <span className="igni-mode-desc">{o.description}</span>
              </span>
            </button>
          ))}
          {locked.map((o) => (
            <div key={o.value} role="menuitemradio" aria-checked={o.value === current} aria-disabled="true" className="igni-mode-item igni-mode-item--locked">
              <span className="igni-mode-check" aria-hidden="true">
                {o.value === current && <CheckIcon size={12} />}
              </span>
              <span className="igni-mode-text">
                <span className="igni-mode-name">{o.label}</span>
                <span className="igni-mode-desc">{lock}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      {refusal && (
        <span id={refusalId} className="igni-mode-refusal" role="alert">
          {refusal}
        </span>
      )}
    </div>
  );
}
