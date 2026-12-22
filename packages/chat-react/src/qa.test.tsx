// @vitest-environment jsdom
/**
 * The widget's QA findings, each held down: focus, Escape, the drawer, the
 * theme attribute, the sheet, the launcher's names, and what × clears.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { Composer } from "./Composer.js";
import { ChatLauncher, EXIT_MS } from "./ChatLauncher.js";
import type { ChatEvent } from "./events.js";
import type { ChatTransport } from "./transport.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.style.overflow = "";
});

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
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  const from = css.slice(at);
  return from.slice(0, from.indexOf("}"));
};
const esc = (target: Element | Document = document.activeElement ?? document.body, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(target, { key: "Escape", ...init });

/** Opens the launcher with its drawer, focus on the drawer's first thread. */
async function openDrawer() {
  render(<ChatLauncher chat={{ transport: new FakeTransport() }} defaultOpen />);
  await act(async () => {});
  const toggle = screen.getByRole("button", { name: "Conversations" });
  fireEvent.click(toggle);
  return toggle;
}

describe("D: one bubble for the person's message", () => {
  it("draws only the bubble; the row around it has no background, padding or corners", () => {
    const row = rule(".igni-chat .msg-user");
    expect(row).toContain("display: flex;");
    const later = css.slice(css.indexOf("/* The row: the bubble inside it (.msg-user-bubble) is the only thing drawn. */"));
    const body = later.slice(later.indexOf("{"), later.indexOf("}"));
    expect(body.trim()).toBe("{\n  position: relative;");
    for (const [selector] of css.matchAll(/^\.igni-chat \.msg-user \{[^}]*\}/gm)) {
      expect(selector).not.toMatch(/background|padding|border-radius/);
    }
  });
});

describe("A: one focus ring on the composer", () => {
  it("draws the bar's ring and none on the text box", () => {
    expect(rule(".igni-chat .composer-input:focus,\n.igni-chat .composer-input:focus-visible")).toContain("outline: none;");
    expect(rule(".igni-chat .composer-bar:focus-within")).toMatch(/box-shadow: 0 0 0 3px/);
  });
});

describe("B: long words wrap", () => {
  it("wraps message text anywhere, and leaves code to scroll in its own box", () => {
    expect(rule(".igni-chat .chat-row")).toContain("overflow-wrap: anywhere;");
    expect(rule(".igni-chat .chat-row pre,\n.igni-chat .chat-row pre code")).toContain("overflow-wrap: normal;");
    expect(rule(".igni-chat .msg-assistant pre")).toContain("overflow-x: auto;");
  });
});

describe("C and 2: the drawer inside the panel", () => {
  it("takes the focus on its first thread, and names itself from the toggle", async () => {
    const toggle = await openDrawer();
    expect(document.activeElement?.textContent).toBe("Supplier review");
    const drawer = screen.getByRole("navigation", { name: "Conversations" });
    expect(toggle.getAttribute("aria-controls")).toBe(drawer.id);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("closes alone on Escape, from inside it or from the toggle, and the focus goes back to the toggle", async () => {
    const toggle = await openDrawer();
    esc();
    expect(screen.queryByRole("navigation", { name: "Conversations" })).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.activeElement).toBe(toggle);
    fireEvent.click(toggle);
    toggle.focus();
    esc(toggle);
    expect(screen.queryByRole("navigation", { name: "Conversations" })).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();
    esc(toggle);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("makes what it covers inert while open", async () => {
    const toggle = await openDrawer();
    const behind = document.querySelector(".igni-chat-behind") as HTMLElement;
    expect(behind.hasAttribute("inert")).toBe(true);
    expect(behind.contains(document.querySelector(".composer-input"))).toBe(true);
    esc(toggle);
    expect(behind.hasAttribute("inert")).toBe(false);
    expect(rule(".igni-chat .igni-chat-behind")).toContain("display: contents;");
  });

  it("is shut again when the chat leaves its compact form", async () => {
    const t = new FakeTransport();
    const { rerender } = render(<Chat transport={t} layout="compact" />);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Conversations" }));
    rerender(<Chat transport={t} layout="full" />);
    rerender(<Chat transport={t} layout="compact" />);
    expect(screen.queryByRole("navigation", { name: "Conversations" })).toBeNull();
    expect(screen.getByRole("button", { name: "Conversations" }).getAttribute("aria-expanded")).toBe("false");
  });
});

describe("1: focus is never dropped", () => {
  it("moves to the composer after a suggestion or the host's home page starts the chat", async () => {
    const { unmount } = render(<Chat transport={new FakeTransport()} suggestions={["List vendors"]} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "List vendors" }));
    });
    expect(document.activeElement?.classList.contains("composer-input")).toBe(true);
    unmount();
    render(<Chat transport={new FakeTransport()} home={({ send }) => <button onClick={() => send("Go")}>Start</button>} />);
    await act(async () => {
      fireEvent.click(screen.getByText("Start"));
    });
    expect(document.activeElement?.classList.contains("composer-input")).toBe(true);
  });

  it("moves to the composer after a thread is picked in the drawer", async () => {
    await openDrawer();
    await act(async () => {
      fireEvent.click(screen.getByText("Open controls"));
    });
    expect(document.activeElement?.classList.contains("composer-input")).toBe(true);
  });

  it("lets Escape shut the panel with nothing focused, but not from the host's own page", () => {
    const outside = document.createElement("input");
    document.body.appendChild(outside);
    try {
      render(<ChatLauncher chat={{ transport: new FakeTransport() }} defaultOpen />);
      outside.focus();
      esc(outside);
      expect(screen.getByRole("dialog")).toBeTruthy();
      (document.activeElement as HTMLElement).blur();
      esc(document.body);
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      outside.remove();
    }
  });

  it("leaves Escape alone while shut", () => {
    const onOpenChange = vi.fn();
    render(<ChatLauncher chat={{ transport: new FakeTransport() }} onOpenChange={onOpenChange} />);
    esc(document.body);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("does not shut on an Escape that ends an IME composition", () => {
    render(<ChatLauncher chat={{ transport: new FakeTransport() }} defaultOpen />);
    const input = document.querySelector(".composer-input") as HTMLElement;
    esc(input, { isComposing: true });
    expect(screen.getByRole("dialog")).toBeTruthy();
    esc(input, { keyCode: 229 });
    expect(screen.getByRole("dialog")).toBeTruthy();
    esc(input);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("3: an explicit theme wins over the page's", () => {
  it("applies an ancestor's light theme only where the chat names none", () => {
    const light = css.slice(css.indexOf('.igni-chat[data-theme="light"],'));
    const selector = light.slice(0, light.indexOf("{"));
    expect(selector).toContain('[data-theme="light"] .igni-chat:not([data-theme])');
    expect(selector).toContain('[data-theme="light"] .igni-chat-launcher:not([data-theme])');
    expect(selector).not.toMatch(/\[data-theme="light"\] \.igni-chat,/);
    expect(selector).not.toMatch(/\[data-theme="light"\] \.igni-chat-launcher\s*$/);
  });

  it("writes the theme asked for on the chat and on the launcher", () => {
    const { container } = render(<ChatLauncher chat={{ transport: new FakeTransport(), theme: "dark" }} defaultOpen />);
    expect(container.querySelector(".igni-chat-launcher")?.getAttribute("data-theme")).toBe("dark");
    expect(container.querySelector(".igni-chat")?.getAttribute("data-theme")).toBe("dark");
  });
});

describe("6: the host closing the panel", () => {
  it("does not take the focus from where the host put it", () => {
    const outside = document.createElement("input");
    document.body.appendChild(outside);
    try {
      const { rerender } = render(<ChatLauncher chat={{ transport: new FakeTransport() }} open />);
      outside.focus();
      rerender(<ChatLauncher chat={{ transport: new FakeTransport() }} open={false} />);
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  it("gives the focus back to the launcher when it was in the panel", () => {
    const t = new FakeTransport();
    const { rerender } = render(<ChatLauncher chat={{ transport: t }} open />);
    (document.querySelector(".composer-input") as HTMLElement).focus();
    rerender(<ChatLauncher chat={{ transport: t }} open={false} />);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open chat" }));
  });
});

describe("× and the exit", () => {
  it("clears the conversation only once the panel has shut", () => {
    vi.useFakeTimers();
    const t = new FakeTransport();
    render(<ChatLauncher chat={{ transport: t }} defaultOpen />);
    t.emit({ type: "content_delta", text: "Old answer" });
    fireEvent.click(screen.getByRole("button", { name: "Close chat" }));
    expect(screen.getByText("Old answer")).toBeTruthy();
    act(() => vi.advanceTimersByTime(EXIT_MS - 1));
    expect(screen.queryByText("Old answer")).not.toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText("Old answer")).toBeNull();
  });

  it("clears at once when reopened before the exit ends", () => {
    vi.useFakeTimers();
    const t = new FakeTransport();
    render(<ChatLauncher chat={{ transport: t }} defaultOpen />);
    t.emit({ type: "content_delta", text: "Old answer" });
    fireEvent.click(screen.getByRole("button", { name: "Close chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
    expect(screen.queryByText("Old answer")).toBeNull();
    act(() => vi.advanceTimersByTime(EXIT_MS * 2));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("keeps the conversation when the host keeps the panel open, and after a later minimise", () => {
    vi.useFakeTimers();
    const t = new FakeTransport();
    const onClose = vi.fn();
    const { rerender } = render(<ChatLauncher chat={{ transport: t }} open onClose={onClose} />);
    t.emit({ type: "content_delta", text: "Kept answer" });
    fireEvent.click(screen.getByRole("button", { name: "Close chat" }));
    expect(onClose).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(EXIT_MS * 2));
    expect(screen.getByText("Kept answer")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Minimise chat" }));
    rerender(<ChatLauncher chat={{ transport: t }} open={false} onClose={onClose} />);
    act(() => vi.advanceTimersByTime(EXIT_MS * 2));
    rerender(<ChatLauncher chat={{ transport: t }} open onClose={onClose} />);
    expect(screen.getByText("Kept answer")).toBeTruthy();
  });

  it("shuts by fading, kept laid out so the conversation keeps its place", () => {
    const shut = rule(".igni-chat-launcher-panel[hidden]");
    expect(shut).toContain("display: flex;");
    expect(shut).toContain("visibility: hidden;");
    expect(shut).toContain("visibility 0s linear 0.16s");
    expect(shut).toContain("pointer-events: none;");
  });
});

describe("the phone sheet", () => {
  let matches = true;
  beforeEach(() => {
    matches = true;
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({ matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
  });

  it("is modal, keeps Tab inside, and stops the page behind from scrolling until it shuts", () => {
    document.body.style.overflow = "auto";
    render(<ChatLauncher chat={{ transport: new FakeTransport() }} />);
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
    const panel = screen.getByRole("dialog");
    expect(panel.getAttribute("aria-modal")).toBe("true");
    expect(document.body.style.overflow).toBe("hidden");
    const reachable = Array.from(panel.querySelectorAll("button:not([disabled]), textarea")) as HTMLElement[];
    const last = reachable[reachable.length - 1];
    const first = reachable[0];
    expect(last.classList.contains("composer-input")).toBe(true);
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
    const middle = reachable[1];
    middle.focus();
    fireEvent.keyDown(middle, { key: "Tab" });
    expect(document.activeElement).toBe(middle);
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    fireEvent.keyDown(outside, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    outside.remove();
    esc();
    expect(document.body.style.overflow).toBe("auto");
  });

  it("gives the page its scrolling back on unmount", () => {
    document.body.style.overflow = "scroll";
    const { unmount } = render(<ChatLauncher chat={{ transport: new FakeTransport() }} defaultOpen />);
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("scroll");
  });

  it("is a plain non-modal panel on a wider screen", () => {
    matches = false;
    document.body.style.overflow = "auto";
    render(<ChatLauncher chat={{ transport: new FakeTransport() }} defaultOpen />);
    expect(screen.getByRole("dialog").hasAttribute("aria-modal")).toBe(false);
    expect(document.body.style.overflow).toBe("auto");
  });

  it("respects safe areas and keeps scrolling inside, with a dynamic viewport height", () => {
    const phone = css.slice(css.indexOf("@media (max-width: 479px)"));
    expect(phone).toMatch(/padding: env\(safe-area-inset-top, 0px\)/);
    expect(rule(".igni-chat-launcher-panel [data-virtuoso-scroller]")).toContain("overscroll-behavior: contain;");
    const panel = rule(".igni-chat-launcher-panel");
    expect(panel).toMatch(/height: min\(var\(--launcher-h, 640px\), calc\(100vh[^;]*;\s*height: min\(var\(--launcher-h, 640px\), calc\(100dvh/);
  });
});

describe("the main-button text colour", () => {
  it("is the one on-primary colour on Send, Stop, Allow once, the spinner and the launcher", () => {
    expect(rule(".igni-chat .composer-bar > .button.composer-send")).toContain("color: var(--on-primary);");
    expect(rule(".igni-chat .button.button--primary")).toContain("color: var(--on-primary);");
    expect(rule(".igni-chat .button.button--primary .icon-spinner")).toContain("border-top-color: var(--on-primary);");
    expect(rule(".igni-chat-launcher-button")).toContain("color: var(--on-primary);");
    expect(css).not.toMatch(/color: #fff;/);
  });
});

describe("the host's composer controls", () => {
  it("are not dressed as Send or attach", () => {
    render(
      <Composer running={false} onSend={() => {}} onStop={() => {}} onUpload={async () => ({ name: "a", path: "a" })} start={<button className="button button--icon">Mine</button>} />,
    );
    expect(screen.getByRole("button", { name: "Send" }).classList.contains("composer-send")).toBe(true);
    expect(screen.getByRole("button", { name: "Attach files" }).classList.contains("composer-attach")).toBe(true);
    expect(screen.getByText("Mine").classList.contains("composer-attach")).toBe(false);
    expect(css).not.toMatch(/\.composer-bar > \.button\.button--(primary|icon)/);
  });
});

describe("Next.js App Router", () => {
  it("marks the entries and the components as client modules", () => {
    for (const file of ["index.ts", "visualize/index.ts", "Chat.tsx", "ChatLauncher.tsx", "Composer.tsx", "ConversationList.tsx", "items/ApprovalCard.tsx"]) {
      expect(readFileSync(resolve(__dirname, file), "utf-8").startsWith('"use client";\n'), file).toBe(true);
    }
  });
});
