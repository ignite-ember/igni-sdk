// @vitest-environment jsdom
/**
 * Replies render as igni's app renders them: repaired markdown, GFM tables,
 * code fences in the copyable block, links that leave the page opened apart,
 * and raw HTML kept as text.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ChatMarkdown } from "./ChatMarkdown.js";

afterEach(cleanup);

describe("a reply", () => {
  it("renders a table written on one line", () => {
    const { container } = render(<ChatMarkdown text={"| a | b | |---|---| | 1 | 2 |"} />);
    expect(container.querySelector("table")).toBeTruthy();
  });

  it("puts a code fence in the copyable block", () => {
    render(<ChatMarkdown text={"```ts\nconst a = 1;\n```"} />);
    expect(screen.getByLabelText("Copy code")).toBeTruthy();
  });

  it("opens a link that leaves the page apart from it", () => {
    render(<ChatMarkdown text={"[igni](https://igni.sh)"} />);
    const link = screen.getByText("igni");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("keeps raw HTML as text", () => {
    const { container } = render(<ChatMarkdown text={"<img src=x onerror=alert(1)>"} />);
    expect(container.querySelector("img")).toBeNull();
  });
});
