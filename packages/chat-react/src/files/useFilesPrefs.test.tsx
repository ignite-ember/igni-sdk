// @vitest-environment jsdom
/** The kept preferences: whatever the browser's storage holds, or refuses. */
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_PREFS, PREFS_KEY, readPrefs, useFilesPrefs } from "./useFilesPrefs.js";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("the preferences", () => {
  it("are kept for the next screen, one change at a time", () => {
    const { result, unmount } = renderHook(() => useFilesPrefs());
    act(() => result.current[1]({ tabSize: 8 }));
    act(() => result.current[1]({ treeSide: "left", wordWrap: false }));
    unmount();
    expect(renderHook(() => useFilesPrefs()).result.current[0]).toEqual({ ...DEFAULT_PREFS, tabSize: 8, treeSide: "left", wordWrap: false });
  });

  it.each(["not json", "null", "7", '{"wordWrap":"no","tabSize":3,"treeOpen":1,"treeSide":"top","renderMarkdown":null}'])(
    "are the defaults where storage holds %s",
    (held) => {
      localStorage.setItem(PREFS_KEY, held);
      expect(readPrefs()).toEqual(DEFAULT_PREFS);
    },
  );

  it("hold for the screen where the browser keeps nothing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { result } = renderHook(() => useFilesPrefs());
    act(() => result.current[1]({ wordWrap: false }));
    expect(result.current[0].wordWrap).toBe(false);
  });
});
