import { describe, expect, it, vi } from "vitest";

import { INPUT_CHUNK, TerminalInput } from "./terminalInput.js";

function setup() {
  const sent: string[] = [];
  const answers: Array<{ resolve: () => void; reject: (e: unknown) => void }> = [];
  const failed = vi.fn();
  const input = new TerminalInput((data) => {
    sent.push(data);
    return new Promise<void>((resolve, reject) => answers.push({ resolve, reject }));
  }, failed);
  const answer = async (ok = true) => {
    const next = answers.shift()!;
    if (ok) next.resolve();
    else next.reject(new Error("lost"));
    await new Promise((r) => setTimeout(r, 0));
  };
  return { input, sent, answer, failed };
}

describe("TerminalInput", () => {
  it("sends one call at a time, in the order typed, with what waited together", async () => {
    const { input, sent, answer } = setup();
    for (const key of "ls -la") input.type(key);
    expect(sent).toEqual(["l"]);
    await answer();
    expect(sent).toEqual(["l", "s -la"]);
    await answer();
    input.type("\r");
    expect(sent).toEqual(["l", "s -la", "\r"]);
  });

  it("sends a long paste in parts, and no part ends inside a character", async () => {
    const { input, sent, answer } = setup();
    const text = "a".repeat(INPUT_CHUNK - 1) + "😀" + "b".repeat(INPUT_CHUNK);
    input.type(text);
    while (sent.join("").length < text.length) await answer();
    expect(sent.join("")).toBe(text);
    for (const part of sent) {
      expect(part.length).toBeLessThanOrEqual(INPUT_CHUNK);
      expect(part).not.toMatch(/[\ud800-\udbff]$/);
    }
  });

  it("drops the rest when a part is lost, and says so once", async () => {
    const { input, sent, answer, failed } = setup();
    input.type("a");
    input.type("rm -rf build\r");
    await answer(false);
    expect(sent).toEqual(["a"]);
    expect(failed).toHaveBeenCalledTimes(1);
  });
});
