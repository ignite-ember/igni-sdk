// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useWorkspaceAccess } from "./useWorkspaceAccess.js";
import { readWorkspaceEvent, type WorkspaceAccess, type WorkspaceEvent } from "./workspace.js";

const CHANGED = { type: "push_notification", channel: "workspace_access_changed", payload: {} };

function setup() {
  let say: (event: WorkspaceEvent) => void = () => undefined;
  const answers: Array<{ resolve: (a: WorkspaceAccess) => void; reject: (e: unknown) => void }> = [];
  const transport = {
    access: vi.fn(() => new Promise<WorkspaceAccess>((resolve, reject) => answers.push({ resolve, reject }))),
    subscribe: (fn: (event: WorkspaceEvent) => void) => {
      say = fn;
      return () => undefined;
    },
  };
  const { result } = renderHook(() => useWorkspaceAccess(transport, "files"));
  return {
    transport,
    state: () => result.current[0].state,
    say: (event: object) => act(async () => say(event as WorkspaceEvent)),
    answer: (at: number, files: boolean) => act(async () => answers[at].resolve({ terminal: !files, files })),
    fail: (at: number) => act(async () => answers[at].reject(new Error("away"))),
  };
}

describe("whether a part of the workspace is open", () => {
  it("is its own part's answer", async () => {
    const { state, answer } = setup();
    expect(state()).toBe("asking");
    await answer(0, true);
    expect(state()).toBe("open");
  });

  it("is open without asking when the host does not say", () => {
    const transport = {};
    const { result } = renderHook(() => useWorkspaceAccess(transport, "terminal"));
    expect(result.current[0]).toEqual({ state: "open" });
  });

  it("is asked again when igni says it changed and when the way to igni is back", async () => {
    const { transport, state, say, answer } = setup();
    await answer(0, true);
    await say(CHANGED);
    await answer(1, false);
    expect(state()).toBe("closed");
    await say({ type: "workspace_connection", connected: false });
    expect(transport.access).toHaveBeenCalledTimes(2);
    await say({ type: "workspace_connection", connected: true });
    expect(transport.access).toHaveBeenCalledTimes(3);
  });

  it("is the last question's answer, whichever came last", async () => {
    const { state, say, answer } = setup();
    await say(CHANGED);
    await answer(1, false);
    await answer(0, true);
    expect(state()).toBe("closed");
  });

  it("stays as it was known when asking again fails", async () => {
    const { state, say, answer, fail } = setup();
    await answer(0, true);
    await say(CHANGED);
    await fail(1);
    expect(state()).toBe("open");
  });
});

describe("readWorkspaceEvent", () => {
  it("reads a push and the state of the way to igni, and nothing else", () => {
    expect(readWorkspaceEvent(CHANGED)).toEqual({ kind: "push", channel: "workspace_access_changed", payload: {} });
    expect(readWorkspaceEvent({ type: "workspace_entered" })).toEqual({ kind: "entered" });
    expect(readWorkspaceEvent({ type: "workspace_connection" })).toEqual({ kind: "connection", connected: false });
    expect(readWorkspaceEvent({ type: "push_notification" })).toBeNull();
    expect(readWorkspaceEvent({ type: "run_completed" })).toBeNull();
    expect(readWorkspaceEvent(null as never)).toBeNull();
  });
});
