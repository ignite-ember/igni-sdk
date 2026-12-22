// @vitest-environment jsdom
/**
 * `<ChatLauncher tabs>`: one corner widget holding the chat and the host's
 * screens, as an ARIA tablist the arrow keys move through. Without `tabs` the
 * panel is the chat alone, as before.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-virtuoso", async () => {
  const { forwardRef } = await import("react");
  return {
    Virtuoso: forwardRef(function Virtuoso({ data, itemContent }: { data: unknown[]; itemContent: (i: number, item: unknown) => ReactNode }) {
      return <div>{data.map((item, i) => <div key={i}>{itemContent(i, item)}</div>)}</div>;
    }),
  };
});

import { CHAT_TAB, ChatLauncher } from "./ChatLauncher.js";
import type { ChatTransport } from "./transport.js";

afterEach(cleanup);

function transport(): ChatTransport {
  return {
    subscribe: () => () => undefined,
    send: async () => undefined,
    approve: async () => undefined,
    cancel: async () => undefined,
    retry: async () => undefined,
    upload: async (f: File) => ({ name: f.name, path: f.name }),
    listThreads: async () => [{ session_id: "s1", name: "First" }],
  };
}

const TABS = [
  { id: "workflows", label: "Workflows", content: <p>Workflows screen</p> },
  { id: "schedules", label: "Schedules", content: <input aria-label="Schedule search" /> },
  { id: "files", label: "Files", content: <p>Files screen</p> },
];

describe("<ChatLauncher tabs>", () => {
  it("has no tab bar without tabs, as before", () => {
    render(<ChatLauncher chat={{ transport: transport() }} defaultOpen />);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(document.querySelector(".composer-input")).not.toBeNull();
  });

  it("lists the chat first, then the host's screens, and shows the chat", () => {
    render(<ChatLauncher chat={{ transport: transport() }} tabs={TABS} defaultOpen />);
    const list = screen.getByRole("tablist", { name: "Sections" });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Chat", "Workflows", "Schedules", "Files"]);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1, -1]);
    const panel = screen.getByRole("tabpanel");
    expect(panel.getAttribute("aria-labelledby")).toBe(tabs[0].id);
    expect(tabs[0].getAttribute("aria-controls")).toBe(panel.id);
    expect(screen.queryByText("Workflows screen")).toBeNull();
  });

  it("opens a tab on click, keeps the chat mounted, and hides the chat's thread toggle", () => {
    const onTabChange = vi.fn();
    const { container } = render(<ChatLauncher chat={{ transport: transport() }} tabs={TABS} onTabChange={onTabChange} defaultOpen />);
    fireEvent.click(screen.getByRole("tab", { name: "Workflows" }));
    expect(onTabChange).toHaveBeenCalledWith("workflows");
    expect(screen.getByRole("tabpanel").textContent).toBe("Workflows screen");
    expect(container.querySelector(".composer-input")).not.toBeNull();
    expect((container.querySelector(".igni-chat-launcher-bar") as HTMLElement).hidden).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "Workflows" }));
    expect(onTabChange).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("tab", { name: "Chat" }));
    expect((container.querySelector(".igni-chat-launcher-bar") as HTMLElement).hidden).toBe(false);
    expect(screen.getByText("Workflows screen", { selector: "p" }).closest("[role=tabpanel]")?.hasAttribute("hidden")).toBe(true);
  });

  it("moves with the arrow keys, Home and End, wrapping around, and focuses the tab", () => {
    render(<ChatLauncher chat={{ transport: transport() }} tabs={TABS} defaultOpen />);
    const tab = (name: string) => screen.getByRole("tab", { name });
    tab("Chat").focus();
    fireEvent.keyDown(tab("Chat"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab("Workflows"));
    expect(tab("Workflows").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(tab("Workflows"), { key: "End" });
    expect(document.activeElement).toBe(tab("Files"));
    fireEvent.keyDown(tab("Files"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab("Chat"));
    fireEvent.keyDown(tab("Chat"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(tab("Files"));
    fireEvent.keyDown(tab("Files"), { key: "Home" });
    expect(document.activeElement).toBe(tab("Chat"));
    expect(fireEvent.keyDown(tab("Chat"), { key: "a" })).toBe(true);
  });

  it("keeps what the person did in a tab when they come back", () => {
    render(<ChatLauncher chat={{ transport: transport() }} tabs={TABS} defaultOpen />);
    fireEvent.click(screen.getByRole("tab", { name: "Schedules" }));
    fireEvent.change(screen.getByLabelText("Schedule search"), { target: { value: "nightly" } });
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    fireEvent.click(screen.getByRole("tab", { name: "Schedules" }));
    expect((screen.getByLabelText("Schedule search") as HTMLInputElement).value).toBe("nightly");
  });

  it("opens on the tab asked for, and focuses it when the panel opens", () => {
    const { rerender } = render(<ChatLauncher chat={{ transport: transport() }} tabs={TABS} defaultTab="files" open={false} />);
    rerender(<ChatLauncher chat={{ transport: transport() }} tabs={TABS} defaultTab="files" open />);
    expect(screen.getByRole("tab", { name: "Files" }).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Files" }));
    expect(screen.getByRole("tabpanel").textContent).toBe("Files screen");
  });

  it("falls back to the chat for a default tab it does not have", () => {
    render(<ChatLauncher chat={{ transport: transport() }} tabs={TABS} defaultTab="nope" defaultOpen />);
    expect(screen.getByRole("tab", { name: "Chat" }).getAttribute("aria-selected")).toBe("true");
    expect(CHAT_TAB).toBe("chat");
  });

  it("names the chat tab as the host says", () => {
    render(<ChatLauncher chat={{ transport: transport() }} tabs={TABS} chatTabLabel="Ask" defaultOpen />);
    expect(screen.getByRole("tab", { name: "Ask" })).toBeTruthy();
  });
});
