// @vitest-environment jsdom
/**
 * `<ChatLauncher tabs>`: the chat and the host's views in one corner widget,
 * switched from a ⋯ menu in the header. Without `tabs` the panel is the chat
 * alone, as before.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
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
import { ScreenFrame } from "./screens/ScreenFrame.js";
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

const VIEWS = [
  { id: "workflows", label: "Workflows", content: <p>Workflows screen</p> },
  { id: "schedules", label: "Schedules", content: <input aria-label="Schedule search" /> },
  { id: "files", label: "Files", content: <p>Files screen</p> },
];

const more = () => screen.getByRole("button", { name: "Views" });
const item = (name: string) => screen.getByRole("menuitemradio", { name });
const bar = (c: HTMLElement) => c.querySelector(".igni-chat-launcher-bar") as HTMLElement;

describe("<ChatLauncher tabs>", () => {
  it("has no ⋯ menu without views, as before", () => {
    render(<ChatLauncher chat={{ transport: transport() }} title="Isora" defaultOpen />);
    expect(screen.queryByRole("button", { name: "Views" })).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(document.querySelector(".composer-input")).not.toBeNull();
  });

  it("opens a menu of the views from ⋯, the current one checked and focused", () => {
    render(<ChatLauncher chat={{ transport: transport() }} tabs={VIEWS} defaultOpen />);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(more().getAttribute("aria-haspopup")).toBe("menu");
    expect(more().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(more());
    const menu = screen.getByRole("menu", { name: "Views" });
    expect(more().getAttribute("aria-expanded")).toBe("true");
    expect(more().getAttribute("aria-controls")).toBe(menu.id);
    expect(within(menu).getAllByRole("menuitemradio").map((i) => i.textContent)).toEqual(["Chat", "Workflows", "Schedules", "Files"]);
    expect(item("Chat").getAttribute("aria-checked")).toBe("true");
    expect(item("Files").getAttribute("aria-checked")).toBe("false");
    expect(document.activeElement).toBe(item("Chat"));
    fireEvent.click(more());
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("swaps the panel to a picked view: its name in the header, back to the chat, no thread toggle", () => {
    const onTabChange = vi.fn();
    const { container } = render(
      <ChatLauncher chat={{ transport: transport() }} title="Isora assistant" tabs={VIEWS} onTabChange={onTabChange} defaultOpen />,
    );
    expect(screen.getByRole("dialog").textContent).toContain("Isora assistant");
    fireEvent.click(more());
    fireEvent.click(item("Schedules"));
    expect(onTabChange).toHaveBeenCalledWith("schedules");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more());
    const dialog = screen.getByRole("dialog", { name: "Schedules" });
    expect(within(dialog).getByText("Isora assistant")).toBeTruthy();
    expect(screen.getByLabelText("Schedule search")).toBeTruthy();
    expect(bar(container).hidden).toBe(true);
    expect(container.querySelector(".composer-input")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Chat" }));
    expect(screen.getByRole("dialog", { name: "Isora assistant" })).toBeTruthy();
    expect(bar(container).hidden).toBe(false);
    expect(screen.queryByRole("button", { name: "Back to Chat" })).toBeNull();
    expect(onTabChange).toHaveBeenLastCalledWith("chat");
  });

  it("is used from the keyboard: arrows move and wrap, Home and End, Enter picks", () => {
    render(<ChatLauncher chat={{ transport: transport() }} tabs={VIEWS} defaultOpen />);
    fireEvent.keyDown(more(), { key: "ArrowDown" });
    const menu = screen.getByRole("menu");
    expect(document.activeElement).toBe(item("Chat"));
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(item("Workflows"));
    fireEvent.keyDown(menu, { key: "End" });
    expect(document.activeElement).toBe(item("Files"));
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(item("Chat"));
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(item("Files"));
    fireEvent.keyDown(menu, { key: "Home" });
    expect(document.activeElement).toBe(item("Chat"));
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(fireEvent.keyDown(menu, { key: "q" })).toBe(true);
    fireEvent.click(document.activeElement as HTMLElement);
    expect(screen.getByRole("dialog", { name: "Schedules" })).toBeTruthy();
  });

  it("closes the menu only on Escape, giving focus back to ⋯, and on Tab", () => {
    const onOpenChange = vi.fn();
    render(<ChatLauncher chat={{ transport: transport() }} tabs={VIEWS} defaultOpen onOpenChange={onOpenChange} />);
    const host = vi.fn();
    window.addEventListener("keydown", host);
    fireEvent.click(more());
    expect(fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" })).toBe(false);
    window.removeEventListener("keydown", host);
    expect(host).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog").hidden).toBe(false);
    fireEvent.click(more());
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Tab" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes on a press outside, not on one inside", () => {
    render(
      <>
        <button>Elsewhere</button>
        <ChatLauncher chat={{ transport: transport() }} tabs={VIEWS} defaultOpen />
      </>,
    );
    fireEvent.click(more());
    fireEvent.pointerDown(item("Files"));
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.pointerDown(more());
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps what the person did in a view when they come back, and reports only real changes", () => {
    const onTabChange = vi.fn();
    render(<ChatLauncher chat={{ transport: transport() }} tabs={VIEWS} onTabChange={onTabChange} defaultOpen />);
    const pick = (name: string) => {
      fireEvent.click(more());
      fireEvent.click(item(name));
    };
    pick("Schedules");
    fireEvent.change(screen.getByLabelText("Schedule search"), { target: { value: "nightly" } });
    pick("Files");
    expect(screen.getByLabelText("Schedule search").closest("[hidden]")).not.toBeNull();
    pick("Schedules");
    expect((screen.getByLabelText("Schedule search") as HTMLInputElement).value).toBe("nightly");
    pick("Schedules");
    expect(onTabChange.mock.calls.map((c) => c[0])).toEqual(["schedules", "files", "schedules"]);
  });

  it("opens on the view asked for, focuses ⋯ when the panel opens there, and closes the menu with the panel", () => {
    const { rerender } = render(<ChatLauncher chat={{ transport: transport() }} tabs={VIEWS} defaultTab="files" open={false} />);
    rerender(<ChatLauncher chat={{ transport: transport() }} tabs={VIEWS} defaultTab="files" open />);
    expect(screen.getByRole("dialog", { name: "Files" })).toBeTruthy();
    expect(screen.getByText("Files screen")).toBeTruthy();
    expect(document.activeElement).toBe(more());
    fireEvent.click(more());
    rerender(<ChatLauncher chat={{ transport: transport() }} tabs={VIEWS} defaultTab="files" open={false} />);
    rerender(<ChatLauncher chat={{ transport: transport() }} tabs={VIEWS} defaultTab="files" open />);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("falls back to the chat for a view it does not have, and names the chat as the host says", () => {
    render(<ChatLauncher chat={{ transport: transport() }} tabs={VIEWS} defaultTab="nope" chatTabLabel="Ask" defaultOpen />);
    act(() => more().click());
    expect(item("Ask").getAttribute("aria-checked")).toBe("true");
    expect(CHAT_TAB).toBe("chat");
  });

  it("puts each view's actions in the panel header, only while that view is open", () => {
    const views = [
      { id: "workflows", label: "Workflows", content: <ScreenFrame title="Workflows" actions={<button>Refresh runs</button>}>{() => <p>runs</p>}</ScreenFrame> },
      { id: "files", label: "Files", content: <ScreenFrame title="Files" actions={<button>Upload</button>}>{() => <p>files</p>}</ScreenFrame> },
    ];
    render(<ChatLauncher chat={{ transport: transport() }} tabs={views} defaultTab="workflows" defaultOpen />);
    const head = document.querySelector(".igni-chat-launcher-head") as HTMLElement;
    const shown = (name: string) => {
      const button = within(head).queryByRole("button", { name, hidden: true });
      return Boolean(button && !button.closest("[hidden]"));
    };
    expect(shown("Refresh runs")).toBe(true);
    expect(within(head).queryByRole("button", { name: "Upload", hidden: true })).toBeNull();
    fireEvent.click(more());
    fireEvent.click(item("Files"));
    expect(shown("Upload")).toBe(true);
    expect(shown("Refresh runs")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Back to Chat" }));
    expect(shown("Upload")).toBe(false);
  });

  it("draws a view's icon in the menu, and none at all when no view has one", () => {
    const { container, unmount } = render(
      <ChatLauncher chat={{ transport: transport() }} tabs={[{ ...VIEWS[0], icon: <svg data-testid="own" /> }, VIEWS[1]]} defaultOpen />,
    );
    fireEvent.click(more());
    expect(within(item("Workflows")).getByTestId("own")).toBeTruthy();
    expect(container.querySelectorAll(".igni-chat-launcher-menu-icon")).toHaveLength(3);
    unmount();
    const plain = render(<ChatLauncher chat={{ transport: transport() }} tabs={VIEWS} defaultOpen />);
    fireEvent.click(more());
    expect(plain.container.querySelector(".igni-chat-launcher-menu-icon")).toBeNull();
  });

  it("lets a view name what it has open in the header, with the one button back", () => {
    function View() {
      const [open, setOpen] = useState(false);
      return (
        <ScreenFrame
          title="Files"
          layout="compact"
          nested={open ? { title: "notes.md", subtitle: "docs", backLabel: "Back to Files", onBack: () => setOpen(false) } : null}
        >
          {() => <button onClick={() => setOpen(true)}>open it</button>}
        </ScreenFrame>
      );
    }
    render(<ChatLauncher chat={{ transport: transport() }} tabs={[{ id: "files", label: "Files", content: <View /> }]} defaultTab="files" defaultOpen />);
    const head = document.querySelector(".igni-chat-launcher-head") as HTMLElement;
    fireEvent.click(screen.getByText("open it"));
    expect(screen.getByRole("dialog", { name: "notes.md" })).toBeTruthy();
    expect(within(head).getByText("docs")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Back/ })).toHaveLength(1);
    fireEvent.click(within(head).getByRole("button", { name: "Back to Files" }));
    expect(screen.getByRole("dialog", { name: "Files" })).toBeTruthy();
    fireEvent.click(within(head).getByRole("button", { name: "Back to Chat" }));
    expect(within(head).queryByText("docs")).toBeNull();
  });
});
