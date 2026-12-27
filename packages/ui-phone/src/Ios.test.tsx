// @vitest-environment jsdom
/**
 * The phone controls as a page uses them: a screen whose large title moves
 * into the bar once scrolled past, rows that are buttons only when they do
 * something, a segmented control, and the screens that take the system's
 * back before what holds them closes.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { IosList, IosRow, IosScreen, IosSegmented, takeInnerBack, useInnerBack } from "./index";

afterEach(cleanup);

describe("IosScreen", () => {
  it("leads its body with the large title and puts it in the bar once scrolled past", () => {
    const { container } = render(
      <IosScreen title="Documents">
        <p>body</p>
      </IosScreen>,
    );
    const shell = container.querySelector(".ios-screen")!;
    expect(screen.getByRole("heading", { level: 1, name: "Documents" })).toBeTruthy();
    expect(shell.hasAttribute("data-title-in-bar")).toBe(false);

    const body = container.querySelector(".ios-scroll")!;
    Object.defineProperty(body, "scrollTop", { value: 60, configurable: true });
    fireEvent.scroll(body);

    expect(shell.hasAttribute("data-title-in-bar")).toBe(true);
    expect(shell.hasAttribute("data-under-bar")).toBe(true);
  });

  it("has its title only in the bar when it is not large", () => {
    const { container } = render(
      <IosScreen title="ADR 7" large={false}>
        <p>body</p>
      </IosScreen>,
    );
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(container.querySelector(".ios-screen")!.hasAttribute("data-title-in-bar")).toBe(true);
  });
});

describe("IosRow", () => {
  it("is a button only when it does something", () => {
    const open = vi.fn();
    render(
      <IosList header="Architecture">
        <IosRow title="ADR 7" chevron onClick={open} />
        <IosRow title="Read only" />
      </IosList>,
    );
    fireEvent.click(screen.getByRole("button", { name: /ADR 7/ }));
    expect(open).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: /Read only/ })).toBeNull();
    expect(screen.getByText("Architecture")).toBeTruthy();
  });
});

describe("IosSegmented", () => {
  it("marks the chosen segment and reports a new choice", () => {
    const choose = vi.fn();
    render(
      <IosSegmented
        label="View"
        options={[
          { key: "list", label: "Documents" },
          { key: "graph", label: "Graph" },
        ]}
        value="list"
        onChange={choose}
      />,
    );
    expect(screen.getByRole("tab", { name: "Documents" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "Graph" }));
    expect(choose).toHaveBeenCalledWith("graph");
  });
});

describe("the system's back", () => {
  it("asks the latest screen first, and none once they have gone", () => {
    const outer = vi.fn(() => true);
    const inner = vi.fn(() => true);
    const first = renderHook(() => useInnerBack(outer));
    const second = renderHook(() => useInnerBack(inner));

    act(() => {
      expect(takeInnerBack()).toBe(true);
    });
    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();

    second.unmount();
    first.unmount();
    expect(takeInnerBack()).toBe(false);
  });
});
