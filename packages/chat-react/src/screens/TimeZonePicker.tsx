"use client";
/**
 * A time zone, chosen from the IANA list: a combobox that filters as the
 * person types (by name or UTC offset), steps with the arrow keys, picks with
 * Enter or a click, and shows each zone's current offset.
 */

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

/** The zones used where the browser cannot list its own (`Intl.supportedValuesOf`). */
export const FALLBACK_ZONES: readonly string[] = Object.freeze([
  "UTC",
  "Africa/Cairo", "Africa/Johannesburg", "Africa/Lagos", "Africa/Nairobi",
  "America/Anchorage", "America/Bogota", "America/Chicago", "America/Denver", "America/Halifax",
  "America/Los_Angeles", "America/Mexico_City", "America/New_York", "America/Phoenix",
  "America/Sao_Paulo", "America/Toronto", "America/Vancouver",
  "Asia/Bangkok", "Asia/Dubai", "Asia/Hong_Kong", "Asia/Jakarta", "Asia/Jerusalem", "Asia/Karachi",
  "Asia/Kolkata", "Asia/Manila", "Asia/Seoul", "Asia/Shanghai", "Asia/Singapore", "Asia/Tokyo",
  "Atlantic/Reykjavik",
  "Australia/Adelaide", "Australia/Brisbane", "Australia/Melbourne", "Australia/Perth", "Australia/Sydney",
  "Europe/Amsterdam", "Europe/Athens", "Europe/Berlin", "Europe/Brussels", "Europe/Dublin",
  "Europe/Helsinki", "Europe/Istanbul", "Europe/Kyiv", "Europe/Lisbon", "Europe/London", "Europe/Madrid",
  "Europe/Paris", "Europe/Prague", "Europe/Rome", "Europe/Stockholm", "Europe/Warsaw", "Europe/Zurich",
  "Pacific/Auckland", "Pacific/Honolulu",
]);

/** Older names some browsers still list, and the IANA name people search for today. */
export const CURRENT_NAMES: Readonly<Record<string, string>> = Object.freeze({
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Europe/Kiev": "Europe/Kyiv",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "America/Godthab": "America/Nuuk",
  "Pacific/Truk": "Pacific/Chuuk",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Enderbury": "Pacific/Kanton",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Louisville": "America/Kentucky/Louisville",
});

/** Every IANA zone this browser knows, by its current name, with `UTC` first; the fallback list where it cannot say. */
export function timeZones(): string[] {
  const list = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone");
  const zones = (list && list.length > 0 ? list : [...FALLBACK_ZONES]).map((z) => CURRENT_NAMES[z] ?? z);
  return ["UTC", ...new Set(zones.filter((z) => z !== "UTC"))];
}

/** The browser's own zone; `UTC` when it cannot say. */
export function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** A zone's offset from UTC at `when`, as `UTC+01:00`; empty for a zone the browser does not know. */
export function zoneOffset(zone: string, when: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
      .formatToParts(when)
      .find((p) => p.type === "timeZoneName")?.value;
    if (!part) return "";
    return part === "GMT" ? "UTC+00:00" : part.replace("GMT", "UTC");
  } catch {
    return "";
  }
}

/** A zone as people read it: `America/New York`. */
function readable(zone: string): string {
  return zone.replace(/_/g, " ");
}

/** The zones whose name or offset contains `query` (case, `_` and spaces aside). */
export function filterZones(zones: readonly string[], query: string, offsets: ReadonlyMap<string, string>): string[] {
  const q = query.trim().toLowerCase().replace(/_/g, " ");
  if (!q) return [...zones];
  return zones.filter((z) => readable(z).toLowerCase().includes(q) || (offsets.get(z) ?? "").toLowerCase().includes(q));
}

/** A time zone picker's props: the zone, what a pick does, and its label. */
export interface TimeZonePickerProps {
  /** The zone chosen; empty for none yet. */
  value: string;
  /** Called with the zone the person picks. */
  onChange: (zone: string) => void;
  /** The id of the element that labels the picker. */
  labelledBy?: string;
  /** The zones offered; every zone the browser knows by default. */
  zones?: readonly string[];
}

/** Pick an IANA time zone: type to filter, arrows to step, Enter to choose, Escape to leave. */
export function TimeZonePicker({ value, onChange, labelledBy, zones }: TimeZonePickerProps) {
  const all = useMemo(() => {
    const base = zones ? [...zones] : timeZones();
    return value && !base.includes(value) ? [value, ...base] : base;
  }, [zones, value]);
  const offsets = useMemo(() => {
    const now = new Date();
    return new Map(all.map((z) => [z, zoneOffset(z, now)]));
  }, [all]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const list = useRef<HTMLUListElement>(null);
  const shown = useMemo(() => filterZones(all, query, offsets), [all, query, offsets]);

  const start = () => {
    setQuery("");
    setActive(Math.max(0, all.indexOf(value)));
    setOpen(true);
  };

  const pick = (zone: string | undefined) => {
    if (zone) onChange(zone);
    setOpen(false);
    setQuery("");
  };

  useEffect(() => {
    if (!open) return;
    const option = list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    option?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return start();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => Math.min(Math.max(i + step, 0), Math.max(shown.length - 1, 0)));
    } else if (e.key === "Home" && open) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End" && open) {
      e.preventDefault();
      setActive(Math.max(shown.length - 1, 0));
    } else if (e.key === "Enter") {
      if (!open) return;
      e.preventDefault();
      pick(shown[active]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setQuery("");
    }
  };

  const display = value ? `${readable(value)}${offsets.get(value) ? ` · ${offsets.get(value)}` : ""}` : "";
  const activeId = open && shown[active] ? `${listId}-${active}` : undefined;

  return (
    <div className="igni-tz" data-open={open || undefined}>
      <input
        className="igni-screen-input igni-tz-input"
        role="combobox"
        aria-labelledby={labelledBy}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        autoComplete="off"
        spellCheck={false}
        placeholder={open ? "Type a city or UTC+2…" : "Choose a time zone"}
        value={open ? query : display}
        onFocus={start}
        onClick={() => !open && start()}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          if (!open) setOpen(true);
        }}
        onKeyDown={onKeyDown}
      />
      <ul id={listId} ref={list} className="igni-tz-list" role="listbox" aria-labelledby={labelledBy} hidden={!open}>
        {open && shown.length === 0 && <li className="igni-tz-none">No zone matches.</li>}
        {open &&
          shown.map((zone, i) => (
            <li
              key={zone}
              id={`${listId}-${i}`}
              data-index={i}
              role="option"
              aria-selected={zone === value}
              data-active={i === active || undefined}
              className="igni-tz-option"
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(zone)}
            >
              <span className="igni-tz-name">{readable(zone)}</span>
              <span className="igni-tz-offset">{offsets.get(zone)}</span>
            </li>
          ))}
      </ul>
    </div>
  );
}
