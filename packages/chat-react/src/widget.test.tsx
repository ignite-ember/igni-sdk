// @vitest-environment jsdom
/**
 * `<Chat>` in a small place: the greeting, the main-button and inset tokens,
 * the compact layout's drawer, and `<ChatLauncher>` as a site widget.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-virtuoso", async () => {
  const { forwardRef } = await import("react");
  return {
    Virtuoso: forwardRef(function Virtuoso({
      data,
      itemContent,
    }: {
      data: unknown[];
      itemContent: (i: number, item: unknown) => ReactNode;
    }) {
      return (
        <div>
          {data.map((item, i) => (
            <div key={i} data-testid="row">
              {itemContent(i, item)}
            </div>
          ))}
        </div>
      );
    }),
  };
});

import { Chat } from "./Chat.js";
import { ChatItemView } from "./ChatItemView.js";
import { ChatLauncher } from "./ChatLauncher.js";
import type { ChatEvent } from "./events.js";
import type { ChatTransport } from "./transport.js";
import { TOKEN_PROPERTIES } from "./tokens.js";

afterEach(cleanup);

class FakeTransport implements ChatTransport {
  listThreads = vi.fn(async () => [
    { session_id: "s1", name: "Supplier review" },
    { session_id: "s2", name: "Open controls" },
  ]);
  openThread = vi.fn(async () => []);
  listener: ((event: ChatEvent) => void) | null = null;
  send = vi.fn(async () => {});
  approve = vi.fn(async () => {});
  cancel = vi.fn(async () => {});
  retry = vi.fn(async () => {});
  upload = vi.fn(async (file: File) => ({ name: file.name, path: `attachment:${file.name}` }));
  decidePlan = vi.fn(async () => {});

  subscribe(onEvent: (event: ChatEvent) => void) {
    this.listener = onEvent;
    return () => {
      this.listener = null;
    };
  }

  emit(...events: ChatEvent[]) {
    act(() => {
      for (const event of events) this.listener?.(event);
    });
  }
}


const css = readFileSync(resolve(__dirname, "../chat.css"), "utf-8");

describe("the greeting", () => {
  it("heads the suggestions when there is no home page, and a host may word it", () => {
    const { unmount } = render(<Chat transport={new FakeTransport()} suggestions={["List vendors"]} />);
    expect(screen.getByRole("heading", { name: "How can I help?" })).toBeTruthy();
    unmount();
    render(<Chat transport={new FakeTransport()} suggestions={["List vendors"]} greeting="Ask Isora" />);
    expect(screen.getByRole("heading", { name: "Ask Isora" })).toBeTruthy();
  });

  it("is left to the host's own home page unless given", () => {
    const { unmount } = render(<Chat transport={new FakeTransport()} home={<p>Mine</p>} suggestions={["x"]} />);
    expect(screen.queryByRole("heading")).toBeNull();
    unmount();
    render(<Chat transport={new FakeTransport()} home={<p>Mine</p>} greeting="Hello" />);
    expect(screen.getByRole("heading", { name: "Hello" })).toBeTruthy();
  });
});

describe("the home page's look", () => {
  it("draws the mark over the greeting and the intro under it", () => {
    render(
      <Chat
        transport={new FakeTransport()}
        suggestions={["List vendors"]}
        mark={<img alt="Isora" src="x.svg" />}
        intro="Ask about your controls and vendors."
      />,
    );
    const heading = screen.getByRole("heading", { name: "How can I help?" });
    const mark = screen.getByAltText("Isora");
    expect(mark.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Ask about your controls and vendors.").tagName).toBe("P");
  });

  it("draws each suggestion as a card with an arrow, its name the prompt", () => {
    render(<Chat transport={new FakeTransport()} suggestions={["List vendors"]} />);
    const card = screen.getByRole("button", { name: "List vendors" });
    expect(card.querySelector(".chat-home-suggestion-arrow svg")).not.toBeNull();
    expect(css).toMatch(/\.chat-home-suggestion:hover \{[^}]*border-color: color-mix\(in srgb, var\(--accent\)/);
    expect(css).toMatch(/\[data-layout="compact"\] \.chat-home-suggestions \{[^}]*flex-direction: column/);
  });
});

describe("the composer's look", () => {
  it("sends with a round button in the accent unless the host sets primary", () => {
    const rule = css.slice(css.indexOf(".igni-chat .composer-bar > .button.composer-send {"));
    const body = rule.slice(0, rule.indexOf("}"));
    expect(body).toContain("border-radius: 50%;");
    expect(body).toContain("background: var(--igni-chat-primary, var(--accent));");
    expect(body).toContain("color: var(--on-primary);");
    expect(css).toMatch(/\.composer-input::placeholder \{[^}]*color: var\(--fg-faint\)/);
  });
});

describe("the approval card's look when compact", () => {
  it("names the tool in a chip beside the question, without changing what it says", () => {
    const { container } = render(
      <ChatItemView
        item={{
          kind: "approval",
          id: "a1",
          runId: "r1",
          state: "pending",
          requirements: [{ requirement_id: "q1", tool_name: "docchain_update", friendly_name: "Update document" }],
        } as never}
        slots={{ onApprove: () => {} }}
      />,
    );
    const chip = container.querySelector(".approval-card-tool") as HTMLElement;
    expect(chip.textContent).toBe("docchain_update");
    expect(chip.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByText(/Allow Update document\?/)).toBeTruthy();
    expect(css).toMatch(/\.igni-chat \.approval-card-tool \{\s*display: none;/);
    expect(css).toMatch(/\[data-layout="compact"\] \.hitl-args \{[^}]*background: var\(--bg-inset\)/);
  });
});

describe("the main-button and inset tokens", () => {
  it("are written on the root", () => {
    const { container } = render(
      <Chat transport={new FakeTransport()} tokens={{ primary: "#0a66ff", onPrimary: "#ffffff", inset: "#eef2f7" }} />,
    );
    const root = container.querySelector(".igni-chat") as HTMLElement;
    expect(root.style.getPropertyValue("--igni-chat-primary")).toBe("#0a66ff");
    expect(root.style.getPropertyValue("--igni-chat-on-primary")).toBe("#ffffff");
    expect(root.style.getPropertyValue("--igni-chat-inset")).toBe("#eef2f7");
  });

  it("colour the main buttons, keeping igni's text-on-page look by default", () => {
    expect(css).toContain("--primary: var(--igni-chat-primary, var(--fg));");
    expect(css).toContain("--on-primary: var(--igni-chat-on-primary, var(--bg));");
    const rule = css.slice(css.indexOf(".igni-chat .button.button--primary {"));
    expect(rule.slice(0, rule.indexOf("}"))).toContain("background: var(--primary);");
    expect(rule.slice(0, rule.indexOf("}"))).toContain("color: var(--on-primary);");
  });

  it("fill code blocks and wells in both themes", () => {
    expect(css).toContain("--bg-inset: var(--igni-chat-inset, #1f1f1d);");
    expect(css).toContain("--bg-inset: var(--igni-chat-inset, #f1efe9);");
    expect(css).not.toMatch(/--bg-inset: #/);
  });

  it("leave no colour of a theme block that a host would see unrouted", () => {
    const blocks = css.slice(0, css.indexOf("/* The styled default's own layout. */"));
    for (const name of ["--border-soft", "--scroll-thumb", "--accent-blue", "--accent-blue-text", "--danger-text"]) {
      expect(blocks, name).not.toMatch(new RegExp(`${name}: #`));
    }
    expect(css).not.toMatch(/var\(--accent-(green|red|orange),/);
  });

  it("are among the tokens", () => {
    expect(TOKEN_PROPERTIES.primary).toBe("--igni-chat-primary");
    expect(TOKEN_PROPERTIES.onPrimary).toBe("--igni-chat-on-primary");
    expect(TOKEN_PROPERTIES.inset).toBe("--igni-chat-inset");
  });
});

describe("the compact layout", () => {
  it("puts the thread list in a drawer the header opens", async () => {
    const t = new FakeTransport();
    const { container } = render(<Chat transport={t} layout="compact" />);
    await act(async () => {});
    expect(container.querySelector(".igni-chat")?.getAttribute("data-layout")).toBe("compact");
    expect(container.querySelector(".igni-chat-threads")).toBeNull();
    expect(screen.queryByText("Supplier review")).toBeNull();
    const toggle = screen.getByRole("button", { name: "Conversations" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Supplier review")).toBeTruthy();
  });

  it("closes the drawer on a pick, on Escape and on ×", async () => {
    const t = new FakeTransport();
    render(<Chat transport={t} layout="compact" />);
    await act(async () => {});
    const toggle = screen.getByRole("button", { name: "Conversations" });
    fireEvent.click(toggle);
    await act(async () => {
      fireEvent.click(screen.getByText("Open controls"));
    });
    expect(t.openThread).toHaveBeenCalledWith("s2");
    expect(screen.queryByText("Supplier review")).toBeNull();
    fireEvent.click(toggle);
    fireEvent.keyDown(screen.getByText("Supplier review"), { key: "Escape" });
    expect(screen.queryByText("Supplier review")).toBeNull();
    expect(document.activeElement).toBe(toggle);
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Close conversations" }));
    expect(screen.queryByText("Supplier review")).toBeNull();
  });

  it("keeps the sidebar in the full layout, and auto is full until measured", async () => {
    const t = new FakeTransport();
    const { container, unmount } = render(<Chat transport={t} layout="full" />);
    await act(async () => {});
    expect(container.querySelector(".igni-chat")?.getAttribute("data-layout")).toBe("full");
    expect(container.querySelector(".igni-chat-threads")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Conversations" })).toBeNull();
    unmount();
    const auto = render(<Chat transport={t} />);
    await act(async () => {});
    expect(auto.container.querySelector(".igni-chat-threads")).not.toBeNull();
  });

  it("goes compact when its own width falls under 640px", async () => {
    let fire: ((width: number) => void) | null = null;
    class FakeObserver {
      constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
        fire = (width) => callback([{ contentRect: { width } }]);
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", FakeObserver);
    try {
      const { container } = render(<Chat transport={new FakeTransport()} />);
      await act(async () => {});
      const root = container.querySelector(".igni-chat") as HTMLElement;
      act(() => fire!(380));
      expect(root.getAttribute("data-layout")).toBe("compact");
      act(() => fire!(900));
      expect(root.getAttribute("data-layout")).toBe("full");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("draws its toggle on a solid bar the conversation scrolls beneath", async () => {
    const { container } = render(<Chat transport={new FakeTransport()} layout="compact" />);
    await act(async () => {});
    const bar = container.querySelector(".igni-chat-bar") as HTMLElement;
    expect(bar.querySelector('[aria-label="Conversations"]')).not.toBeNull();
    expect(bar.nextElementSibling?.firstElementChild?.classList.contains("conversation")).toBe(true);
    expect(css).toMatch(/\.igni-chat \.igni-chat-bar \{[^}]*background: var\(--bg-surface\);[^}]*border-bottom: 1px solid var\(--border-soft\)/);
  });

  it("shows no toggle without a thread list", async () => {
    const t = new FakeTransport();
    const { container, unmount } = render(<Chat transport={t} layout="compact" hideThreads />);
    await act(async () => {});
    expect(container.querySelector(".igni-chat-bar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Conversations" })).toBeNull();
    unmount();
    const bare: ChatTransport = new FakeTransport();
    delete (bare as { listThreads?: unknown }).listThreads;
    const second = render(<Chat transport={bare} layout="compact" />);
    expect(second.container.querySelector(".igni-chat-bar")).toBeNull();
  });

  it("is styled: margins narrow, wide content scrolls in its own box, actions wrap", () => {
    const compact = css.slice(css.indexOf("/* The compact layout"));
    expect(compact).toMatch(/\[data-layout="compact"\] \.msg-assistant table \{[^}]*overflow-x: auto/);
    expect(compact).toMatch(/\[data-layout="compact"\] \.approval-card-actions \{[^}]*grid-template-columns: 1fr 1fr/);
    expect(compact).toMatch(/\.approval-card-actions > \.button--primary \{[^}]*grid-column: 1 \/ -1/);
  });
});

describe("the site widget", () => {
  const chat = { transport: new FakeTransport(), suggestions: ["List vendors"] };

  it("is a corner button that opens the chat in a panel, focused on the composer", () => {
    render(<ChatLauncher chat={chat} title="Ask Isora" subtitle="Replies in a minute" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    const launcher = screen.getByRole("button", { name: "Open chat" });
    expect(launcher.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(launcher);
    const panel = screen.getByRole("dialog", { name: "Ask Isora" });
    expect(screen.getByText("Replies in a minute")).toBeTruthy();
    expect(launcher.getAttribute("aria-expanded")).toBe("true");
    expect(launcher.getAttribute("aria-controls")).toBe(panel.id);
    expect(document.activeElement?.classList.contains("composer-input")).toBe(true);
    expect(panel.querySelector(".igni-chat")?.getAttribute("data-layout")).toBe("compact");
  });

  it("minimises on Escape and on −, keeping the conversation, and gives focus back", async () => {
    const t = new FakeTransport();
    render(<ChatLauncher chat={{ transport: t }} />);
    const launcher = screen.getByRole("button", { name: "Open chat" });
    fireEvent.click(launcher);
    t.emit({ type: "content_delta", text: "Kept answer" });
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(launcher);
    fireEvent.click(launcher);
    expect(screen.getByText("Kept answer")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Minimise chat" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(launcher);
    expect(screen.getByText("Kept answer")).toBeTruthy();
  });

  it("closes on ×, clearing the conversation and telling the host", () => {
    const t = new FakeTransport();
    const onClose = vi.fn();
    render(<ChatLauncher chat={{ transport: t }} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
    t.emit({ type: "content_delta", text: "Gone answer" });
    fireEvent.click(screen.getByRole("button", { name: "Close chat" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
    expect(screen.queryByText("Gone answer")).toBeNull();
  });

  it("lets the host hold the open state", () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(<ChatLauncher chat={chat} open={false} onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(<ChatLauncher chat={chat} open onOpenChange={onOpenChange} />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("puts the thread-list toggle in the panel header, not over the conversation", async () => {
    render(<ChatLauncher chat={{ transport: new FakeTransport() }} title="Ask Isora" defaultOpen />);
    await act(async () => {});
    const panel = screen.getByRole("dialog");
    const toggle = screen.getByRole("button", { name: "Conversations" });
    expect(panel.querySelector(".igni-chat-launcher-head")?.contains(toggle)).toBe(true);
    const head = panel.querySelector(".igni-chat-launcher-head") as HTMLElement;
    expect(head.compareDocumentPosition(screen.getByText("Ask Isora")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.querySelector(".igni-chat-bar")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText("Supplier review")).toBeTruthy();
    fireEvent.keyDown(screen.getByText("Supplier review"), { key: "Escape" });
    expect(screen.queryByText("Supplier review")).toBeNull();
    expect(document.activeElement).toBe(toggle);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("hides the launcher behind the phone sheet, and keeps it on a desktop", () => {
    const { container } = render(<ChatLauncher chat={chat} />);
    const root = container.querySelector(".igni-chat-launcher") as HTMLElement;
    expect(root.classList.contains("igni-chat-launcher--open")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
    expect(root.classList.contains("igni-chat-launcher--open")).toBe(true);
    const phone = css.slice(css.indexOf("@media (max-width: 479px)"));
    expect(phone.slice(0, phone.indexOf("@media (prefers"))).toMatch(
      /\.igni-chat-launcher--open \.igni-chat-launcher-button \{\s*display: none;/,
    );
    expect(css.slice(0, css.indexOf("@media (max-width: 479px)"))).not.toMatch(
      /\.igni-chat-launcher--open \.igni-chat-launcher-button \{/,
    );
  });

  it("shows igni's mark in the header and over the greeting, or the host's avatar", () => {
    const { unmount } = render(<ChatLauncher chat={chat} defaultOpen />);
    const panel = screen.getByRole("dialog");
    expect(panel.querySelector(".igni-chat-launcher-avatar svg circle")).not.toBeNull();
    expect(panel.querySelector(".chat-home-mark svg circle")).not.toBeNull();
    unmount();
    render(<ChatLauncher chat={chat} avatar={<img alt="Isora logo" src="x.svg" />} defaultOpen />);
    expect(screen.getAllByAltText("Isora logo")).toHaveLength(2);
  });

  it("cross-fades its icon to a chevron while open", () => {
    const { container } = render(<ChatLauncher chat={chat} />);
    const button = screen.getByRole("button", { name: "Open chat" });
    expect(button.querySelector(".igni-chat-launcher-icon--closed")).not.toBeNull();
    expect(button.querySelector(".igni-chat-launcher-icon--open svg")).not.toBeNull();
    fireEvent.click(button);
    expect(container.querySelector(".igni-chat-launcher--open")).not.toBeNull();
    expect(css).toMatch(/\.igni-chat-launcher--open \.igni-chat-launcher-icon--closed \{[^}]*opacity: 0/);
    expect(css).toMatch(/\.igni-chat-launcher--open \.igni-chat-launcher-icon--open \{[^}]*opacity: 1/);
  });

  it("animates the panel in and out, and not under reduced motion", () => {
    expect(css).toMatch(/@starting-style \{\s*\.igni-chat-launcher-panel \{[^}]*scale\(0\.96\)/);
    expect(css).toMatch(/\.igni-chat-launcher-panel\[hidden\] \{[^}]*scale\(0\.96\)/);
    const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.igni-chat-launcher \*,[\s\S]*transition: none !important;/);
  });

  it("opens on first render with defaultOpen, without taking focus", () => {
    render(<ChatLauncher chat={chat} defaultOpen />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it("says an unread reply in the launcher's name while shut, and leaves Escape to a running composer", () => {
    const { rerender } = render(<ChatLauncher chat={chat} unread />);
    const launcher = screen.getByRole("button", { name: "Open chat, new messages" });
    expect(launcher.querySelector(".igni-chat-launcher-unread")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(launcher);
    expect(launcher.getAttribute("aria-label")).toBe("Hide chat");
    rerender(<ChatLauncher chat={chat} unread={false} />);
    const panel = screen.getByRole("dialog");
    const handled = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    handled.preventDefault();
    act(() => {
      panel.dispatchEvent(handled);
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("takes the host's corner, size, icon, label and theme", () => {
    const { container } = render(
      <ChatLauncher
        chat={{ ...chat, theme: "light", tokens: { accent: "#0a66ff" }, layout: "full" }}
        position="bottom-left"
        offset={32}
        width={360}
        height={560}
        launcherIcon={<span>logo</span>}
        launcherLabel="Ask us"
        closeLabel="Put away"
        defaultOpen
      />,
    );
    const root = container.querySelector(".igni-chat-launcher") as HTMLElement;
    expect(root.classList.contains("igni-chat-launcher--bottom-left")).toBe(true);
    expect(root.getAttribute("data-theme")).toBe("light");
    expect(root.style.getPropertyValue("--igni-chat-accent")).toBe("#0a66ff");
    expect(root.style.getPropertyValue("--launcher-offset")).toBe("32px");
    expect(root.style.getPropertyValue("--launcher-w")).toBe("360px");
    expect(root.style.getPropertyValue("--launcher-h")).toBe("560px");
    expect(screen.getByRole("button", { name: "Put away" }).textContent).toBe("logo");
    expect(screen.getByRole("dialog", { name: "igni" }).querySelector(".igni-chat")?.getAttribute("data-layout")).toBe("full");
  });

  it("is styled from the theme variables, and is a sheet on a phone", () => {
    expect(css).toContain(".igni-chat,\n.igni-chat-launcher {");
    expect(css).toMatch(/\.igni-chat-launcher-button \{[^}]*background: var\(--accent\)/);
    expect(css).toMatch(/@media \(max-width: 479px\) \{[^@]*\.igni-chat-launcher-panel \{[^}]*inset: 0/);
  });
});
