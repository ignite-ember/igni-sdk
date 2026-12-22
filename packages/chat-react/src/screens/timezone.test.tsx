// @vitest-environment jsdom
/**
 * The time zone picker: the zone list and its fallback, offsets, filtering by
 * name or offset, and choosing by keyboard and pointer.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { browserZone, CURRENT_NAMES, FALLBACK_ZONES, filterZones, timeZones, TimeZonePicker, zoneOffset } from "./TimeZonePicker.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ZONES = ["UTC", "America/New_York", "Asia/Kolkata", "Europe/Amsterdam", "Europe/London"];

function Harness({ start = "Europe/Amsterdam", onChange = () => undefined }: { start?: string; onChange?: (z: string) => void }) {
  const [zone, setZone] = useState(start);
  return (
    <>
      <span id="tz-label">Time zone</span>
      <TimeZonePicker
        value={zone}
        zones={ZONES}
        labelledBy="tz-label"
        onChange={(z) => {
          setZone(z);
          onChange(z);
        }}
      />
    </>
  );
}

describe("the zones", () => {
  it("are every zone the browser knows, UTC first, or a fallback list", () => {
    const known = timeZones();
    expect(known[0]).toBe("UTC");
    expect(known.filter((z) => z === "UTC")).toHaveLength(1);
    expect(known).toContain("Europe/Amsterdam");
    expect(known).toContain("Asia/Kolkata");
    expect(known).not.toContain("Asia/Calcutta");
    expect(new Set(known).size).toBe(known.length);
    const spy = vi.spyOn(Intl as unknown as { supportedValuesOf: (k: string) => string[] }, "supportedValuesOf").mockReturnValue([]);
    expect(timeZones()).toEqual(["UTC", ...FALLBACK_ZONES.filter((z) => z !== "UTC")]);
    spy.mockRestore();
  });

  it("carry their offset from UTC", () => {
    const winter = new Date("2026-01-15T12:00:00Z");
    expect(zoneOffset("Europe/Amsterdam", winter)).toBe("UTC+01:00");
    expect(zoneOffset("Asia/Kolkata", winter)).toBe("UTC+05:30");
    expect(zoneOffset("America/New_York", winter)).toBe("UTC-05:00");
    expect(zoneOffset("UTC", winter)).toBe("UTC+00:00");
    expect(zoneOffset("Not/AZone", winter)).toBe("");
    const real = Intl.DateTimeFormat;
    const parts = (value: string | null) =>
      function (this: unknown) {
        return { formatToParts: () => (value === null ? [] : [{ type: "timeZoneName", value }]) };
      } as unknown as () => Intl.DateTimeFormat;
    const plain = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(parts("GMT"));
    expect(zoneOffset("Etc/UTC", winter)).toBe("UTC+00:00");
    plain.mockImplementation(parts(null));
    expect(zoneOffset("Etc/UTC", winter)).toBe("");
    plain.mockRestore();
    expect(Intl.DateTimeFormat).toBe(real);
    for (const name of Object.values(CURRENT_NAMES)) expect(zoneOffset(name, winter), name).not.toBe("");
  });

  it("filter by name (spaces for underscores) or by offset", () => {
    const offsets = new Map([
      ["America/New_York", "UTC-05:00"],
      ["Asia/Kolkata", "UTC+05:30"],
    ]);
    expect(filterZones(ZONES, "new york", offsets)).toEqual(["America/New_York"]);
    expect(filterZones(ZONES, "NEW_YORK", offsets)).toEqual(["America/New_York"]);
    expect(filterZones(ZONES, "+05:30", offsets)).toEqual(["Asia/Kolkata"]);
    expect(filterZones(ZONES, "  ", offsets)).toEqual(ZONES);
  });

  it("default to the browser's own zone", () => {
    expect(browserZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(() => {
      throw new Error("no Intl");
    });
    expect(browserZone()).toBe("UTC");
  });
});

describe("<TimeZonePicker>", () => {
  it("shows the zone and its offset, and lists every zone with offsets when opened", () => {
    render(<Harness />);
    const box = screen.getByRole("combobox", { name: "Time zone" }) as HTMLInputElement;
    expect(box.value).toMatch(/^Europe\/Amsterdam · UTC[+-]\d\d:\d\d$/);
    expect(box.getAttribute("aria-expanded")).toBe("false");
    fireEvent.focus(box);
    expect(box.getAttribute("aria-expanded")).toBe("true");
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(ZONES.length);
    expect(options[1].textContent).toMatch(/America\/New York.*UTC-0[45]:00/);
    expect(screen.getByRole("option", { selected: true }).textContent).toMatch(/Europe\/Amsterdam/);
    expect(box.getAttribute("aria-activedescendant")).toBe(options[3].id);
  });

  it("filters as the person types and picks with the arrows and Enter", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const box = screen.getByRole("combobox") as HTMLInputElement;
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "euro" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent?.split("UTC")[0])).toEqual(["Europe/Amsterdam", "Europe/London"]);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("Europe/London");
    expect(box.getAttribute("aria-expanded")).toBe("false");
    expect(box.value).toMatch(/^Europe\/London/);
  });

  it("steps to either end with Home and End, and up with ArrowUp", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const box = screen.getByRole("combobox");
    fireEvent.focus(box);
    fireEvent.keyDown(box, { key: "End" });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith("Europe/Amsterdam");
    fireEvent.click(box);
    fireEvent.keyDown(box, { key: "Home" });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith("UTC");
  });

  it("picks with a click, and keeps focus in the box", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const box = screen.getByRole("combobox");
    fireEvent.focus(box);
    const option = screen.getByRole("option", { name: /Kolkata/ });
    expect(fireEvent.mouseDown(option)).toBe(false);
    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledWith("Asia/Kolkata");
  });

  it("leaves with Escape without changing the zone, and keeps the key from the panel", () => {
    const onChange = vi.fn();
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    try {
      render(<Harness onChange={onChange} />);
      const box = screen.getByRole("combobox") as HTMLInputElement;
      fireEvent.focus(box);
      fireEvent.change(box, { target: { value: "lon" } });
      expect(fireEvent.keyDown(box, { key: "Escape" })).toBe(false);
      expect(box.getAttribute("aria-expanded")).toBe("false");
      expect(onChange).not.toHaveBeenCalled();
      expect(box.value).toMatch(/^Europe\/Amsterdam/);
      expect(outer).not.toHaveBeenCalled();
      fireEvent.keyDown(box, { key: "Escape" });
      expect(outer).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener("keydown", outer);
    }
  });

  it("opens from the keyboard, says when nothing matches, and closes on blur", () => {
    render(<Harness />);
    const box = screen.getByRole("combobox");
    fireEvent.focus(box);
    fireEvent.blur(box);
    expect(box.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box.getAttribute("aria-expanded")).toBe("true");
    fireEvent.change(box, { target: { value: "atlantis" } });
    expect(screen.getByText("No zone matches.")).toBeTruthy();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.getAttribute("aria-expanded")).toBe("false");
    fireEvent.blur(box);
    fireEvent.change(box, { target: { value: "u" } });
    expect(box.getAttribute("aria-expanded")).toBe("true");
  });

  it("offers a zone the list lacks when it is the one chosen", () => {
    render(<Harness start="Etc/GMT+3" />);
    fireEvent.focus(screen.getByRole("combobox"));
    expect(screen.getAllByRole("option")[0].textContent).toMatch(/^Etc\/GMT\+3/);
  });
});
