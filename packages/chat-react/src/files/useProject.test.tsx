// @vitest-environment jsdom
/** Answers that come out of order, and the window's own signals. */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { FilesTransport, TextFile, WorkspaceFiles } from "./transport.js";
import { FRESH_DEBOUNCE_MS, useFreshSignals, useProjectList, useShownFile } from "./useProject.js";

/** Calls that are answered by hand, in any order. */
function held<T>() {
  const answers: ((value: T) => void)[] = [];
  return { answers, call: () => new Promise<T>((resolve) => answers.push(resolve)) };
}

describe("answers out of order", () => {
  it("leave the newest list", async () => {
    const { answers, call } = held<WorkspaceFiles>();
    const transport = { list: call } as FilesTransport;
    const { result } = renderHook(() => useProjectList(transport, true));
    act(() => void result.current.reload());
    await act(async () => answers[1]({ paths: ["new"], total: 1 }));
    await act(async () => answers[0]({ paths: ["old"], total: 1 }));
    expect(result.current.files?.paths).toEqual(["new"]);
  });

  it("leave the newest reading of a file", async () => {
    const { answers, call } = held<TextFile>();
    const transport = { readText: call } as unknown as FilesTransport;
    const { result } = renderHook(() => useShownFile(transport, "a.txt"));
    act(() => result.current[1]());
    await act(async () => answers[1]({ contents: "new", size: 3 }));
    await act(async () => answers[0]({ contents: "old", size: 3 }));
    expect(result.current[0]).toMatchObject({ state: "text", file: { contents: "new" } });
  });
});

describe("coming back to the page", () => {
  it("reads again on focus and when the page shows, once, and not after leaving", () => {
    vi.useFakeTimers();
    try {
      const fresh = vi.fn();
      const transport = {} as FilesTransport;
      const { unmount } = renderHook(() => useFreshSignals(transport, true, fresh));
      window.dispatchEvent(new Event("focus"));
      vi.advanceTimersByTime(FRESH_DEBOUNCE_MS);
      expect(fresh).toHaveBeenCalledTimes(1);
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
      vi.advanceTimersByTime(FRESH_DEBOUNCE_MS);
      expect(fresh).toHaveBeenCalledTimes(2);
      window.dispatchEvent(new Event("focus"));
      unmount();
      window.dispatchEvent(new Event("focus"));
      vi.advanceTimersByTime(FRESH_DEBOUNCE_MS * 2);
      expect(fresh).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
