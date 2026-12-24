// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { LEAVE_MS, TerminalKeys } from "./terminalKeys.js";

function key(at: number, init: KeyboardEventInit): KeyboardEvent {
  const e = new KeyboardEvent("keydown", init);
  Object.defineProperty(e, "timeStamp", { value: at });
  return e;
}

const C = { key: "c", code: "KeyC", ctrlKey: true };

describe("TerminalKeys", () => {
  it("Escape then Tab leaves, forwards and backwards; Tab on its own is the shell's", () => {
    const keys = new TerminalKeys(false);
    expect(keys.read(key(0, { key: "Tab" }), false)).toBeNull();
    expect(keys.read(key(100, { key: "Escape" }), false)).toBeNull();
    expect(keys.read(key(200, { key: "Tab" }), false)).toBe("leave");
    expect(keys.read(key(300, { key: "Tab" }), false)).toBeNull();
    keys.read(key(400, { key: "Escape" }), false);
    keys.read(key(450, { key: "Shift", shiftKey: true }), false);
    expect(keys.read(key(500, { key: "Tab", shiftKey: true }), false)).toBe("leave");
  });

  it("the way out closes with time and with any other key", () => {
    const keys = new TerminalKeys(false);
    keys.read(key(100, { key: "Escape" }), false);
    expect(keys.read(key(100 + LEAVE_MS, { key: "Tab" }), false)).toBeNull();
    keys.read(key(5000, { key: "Escape" }), false);
    keys.read(key(5010, { key: "j" }), false);
    expect(keys.read(key(5020, { key: "Tab" }), false)).toBeNull();
  });

  it("Ctrl+C interrupts, and copies only what is selected", () => {
    const keys = new TerminalKeys(false);
    expect(keys.read(key(0, C), false)).toBeNull();
    expect(keys.read(key(0, C), true)).toBe("copy");
    expect(keys.read(key(0, { ...C, shiftKey: true }), false)).toBe("copy");
    expect(keys.read(key(0, { key: "v", code: "KeyV", ctrlKey: true }), false)).toBe("paste");
  });

  it("on a Mac Ctrl is always the shell's", () => {
    const keys = new TerminalKeys(true);
    expect(keys.read(key(0, C), true)).toBeNull();
    expect(keys.read(key(0, { key: "v", code: "KeyV", ctrlKey: true }), false)).toBeNull();
  });

  it("⌃⇧` is another terminal everywhere", () => {
    const init = { key: "~", code: "Backquote", ctrlKey: true, shiftKey: true };
    expect(new TerminalKeys(true).read(key(0, init), false)).toBe("new-tab");
    expect(new TerminalKeys(false).read(key(0, init), false)).toBe("new-tab");
    expect(new TerminalKeys(false).read(key(0, { ...init, metaKey: true }), false)).toBeNull();
  });
});
