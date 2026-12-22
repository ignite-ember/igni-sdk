// @vitest-environment jsdom
/**
 * The small rows and pieces: thinking that opens, a tool card that shows its
 * result or diff, a prompt's attachments, info and error lines, the icons the
 * Visualize catalog names, and the lenient reads of a push payload.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { CategoryIcon, NAMED_ICON_PATHS, NamedIcon } from "./Icons.js";
import { ThinkingBlock } from "./items/ThinkingBlock.js";
import { ErrorLine, InfoLine } from "./items/SimpleItems.js";
import { ToolCard } from "./items/ToolCardView.js";
import { UserMessage } from "./items/UserMessage.js";
import type { ToolItem } from "./model.js";
import { WirePayload } from "./wirePayload.js";

afterEach(cleanup);

describe("ThinkingBlock", () => {
  it("keeps its text folded until opened, and folds it again", () => {
    render(<ThinkingBlock text="weighing options" />);
    expect(screen.queryByText("weighing options")).toBeNull();
    fireEvent.click(screen.getByText(/thinking/));
    expect(screen.getByText("weighing options")).toBeTruthy();
    fireEvent.click(screen.getByText(/thinking/));
    expect(screen.queryByText("weighing options")).toBeNull();
  });
});

describe("ToolCard", () => {
  const call: ToolItem = {
    kind: "tool",
    id: 1,
    runId: "r1",
    name: "read_file",
    friendlyName: "Read",
    args: "notes.md",
    status: "done",
    result: "the file's text",
    isError: false,
    diffRows: null,
  };

  it("names the call by its friendly name and opens on its result", () => {
    render(<ToolCard item={call} />);
    expect(screen.getByText("Read")).toBeTruthy();
    expect(screen.queryByText("the file's text")).toBeNull();
    fireEvent.click(screen.getByText("Read"));
    expect(screen.getByText("the file's text")).toBeTruthy();
  });

  it("opens from the keyboard", () => {
    render(<ToolCard item={call} />);
    const header = screen.getByRole("button", { expanded: false });
    fireEvent.keyDown(header, { key: "Enter" });
    expect(screen.getByText("the file's text")).toBeTruthy();
    fireEvent.keyDown(header, { key: " " });
    expect(screen.queryByText("the file's text")).toBeNull();
  });

  it("shows a diff over the result, and says when a call was not run", () => {
    const { container } = render(
      <ToolCard item={{ ...call, name: "edit_file", friendlyName: undefined, status: "rejected", diffRows: [["- old", "+ new"]] }} />,
    );
    expect(screen.getByText("Not run")).toBeTruthy();
    fireEvent.click(screen.getByText("edit_file"));
    expect(container.querySelector(".diff-table")).toBeTruthy();
  });
});

describe("UserMessage", () => {
  it("shows the prompt with its attached files", () => {
    render(
      <UserMessage
        item={{ kind: "user", id: 1, text: "compare these", attachments: [{ name: "q3.xlsx", path: "att/q3.xlsx" }] }}
      />,
    );
    expect(screen.getByText("compare these")).toBeTruthy();
    expect(screen.getByText("q3.xlsx").parentElement?.getAttribute("title")).toBe("att/q3.xlsx");
  });
});

describe("info and error lines", () => {
  it("draw their text", () => {
    render(
      <>
        <InfoLine item={{ kind: "info", id: 1, text: "Run cancelled" }} />
        <ErrorLine item={{ kind: "error", id: 2, text: "provider down" }} />
      </>,
    );
    expect(screen.getByText("Run cancelled")).toBeTruthy();
    expect(screen.getByText("provider down").closest(".error-line")).toBeTruthy();
  });
});

describe("icons", () => {
  it("draws every name the catalog may pick, and info for one it does not know", () => {
    for (const name of Object.keys(NAMED_ICON_PATHS)) {
      const { container } = render(<NamedIcon name={name} />);
      expect(container.querySelector("path")?.getAttribute("d")).toBe(NAMED_ICON_PATHS[name]);
      cleanup();
    }
    const { container } = render(<NamedIcon name="no-such-icon" />);
    expect(container.querySelector("path")?.getAttribute("d")).toBe(NAMED_ICON_PATHS.info);
  });

  it("draws a category's mark at its size", () => {
    const { container } = render(<CategoryIcon category="failed" size={12} />);
    expect(container.querySelector("svg")?.getAttribute("width")).toBe("12");
  });
});

describe("WirePayload", () => {
  const p = new WirePayload({ s: "text", n: 3, b: true, l: [1], o: { a: 1 }, kind: "b", nan: "x" });

  it("reads each field as its kind, or falls back", () => {
    expect(p.value("n")).toBe(3);
    expect(p.string("s")).toBe("text");
    expect(p.string("n", "fb")).toBe("fb");
    expect(p.optionalString("s")).toBe("text");
    expect(p.optionalString("n")).toBeUndefined();
    expect(p.text("n")).toBe("3");
    expect(p.text("missing", "none")).toBe("none");
    expect(p.number("n")).toBe(3);
    expect(p.number("nan")).toBe(0);
    expect(p.optionalNumber("n")).toBe(3);
    expect(p.optionalNumber("s")).toBeUndefined();
    expect(p.flag("b")).toBe(true);
    expect(p.flag("missing")).toBe(false);
    expect(p.oneOf("kind", ["a", "b"] as const, "a")).toBe("b");
    expect(p.oneOf("s", ["a", "b"] as const, "a")).toBe("a");
    expect(p.list("l")).toEqual([1]);
    expect(p.list("s")).toEqual([]);
    expect(p.plainObject("o")).toEqual({ a: 1 });
    expect(p.plainObject("l")).toBeUndefined();
  });

  it("reads nothing from what is not an object", () => {
    for (const raw of [null, "text", [1, 2], 5]) {
      expect(new WirePayload(raw).value("0")).toBeUndefined();
    }
  });
});
