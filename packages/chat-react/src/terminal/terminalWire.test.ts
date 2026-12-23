import { describe, expect, it } from "vitest";

import { readTerminalEvent } from "./terminalWire.js";

const push = (channel: string, payload: unknown) => ({ type: "push_notification", channel, payload });

describe("readTerminalEvent", () => {
  it("reads a shell's output and its end", () => {
    expect(readTerminalEvent(push("terminal_output", { terminal_id: "t1", data: "$ " }))).toEqual({
      channel: "terminal_output",
      id: "t1",
      data: "$ ",
    });
    expect(readTerminalEvent(push("terminal_exited", { terminal_id: "t1", exit_code: 3 }))).toEqual({
      channel: "terminal_exited",
      id: "t1",
      exitCode: 3,
    });
    expect(readTerminalEvent(push("terminal_exited", { terminal_id: "t1" }))).toMatchObject({ exitCode: null });
    expect(readTerminalEvent(push("terminal_output", { terminal_id: "t1", data: 7 }))).toMatchObject({ data: "" });
  });

  it.each([
    ["another push", push("files_changed", { terminal_id: "t1" })],
    ["no terminal", push("terminal_output", { data: "x" })],
    ["no payload", push("terminal_output", null)],
    ["a run's event", { type: "content_delta" }],
  ])("leaves out %s", (_name, event) => {
    expect(readTerminalEvent(event)).toBeNull();
  });
});
