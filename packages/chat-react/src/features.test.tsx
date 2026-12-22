// @vitest-environment jsdom
/**
 * What a host makes of `<Chat>`: its home page and suggestions, the parts it
 * turns off, its own composer controls, and the theme tokens.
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
import { Composer } from "./Composer.js";
import type { ChatEvent } from "./events.js";
import { ALL_FEATURES, ChatFeaturesContext, chatFeatures } from "./features.js";
import { ChatMarkdown } from "./markdown/ChatMarkdown.js";
import type { ChatTransport } from "./transport.js";
import { TOKEN_PROPERTIES, tokenStyle } from "./tokens.js";

afterEach(cleanup);

class FakeTransport implements ChatTransport {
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

const THINK_AND_CALL: ChatEvent[] = [
  { type: "run_started", run_id: "r1" },
  { type: "content_delta", text: "pondering", is_thinking: true },
  { type: "tool_started", run_id: "r1", tool_name: "search_docs", args_summary: "q=x" },
  { type: "content_delta", text: "The answer" },
];

describe("the home page", () => {
  it("is the host's page while empty, and its send starts the conversation", async () => {
    const t = new FakeTransport();
    render(
      <Chat
        transport={t}
        home={({ send }) => (
          <button type="button" onClick={() => send("What is overdue?")}>
            Start
          </button>
        )}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByText("Start"));
    });
    expect(t.send).toHaveBeenCalledWith("What is overdue?", []);
    expect(screen.queryByText("Start")).toBeNull();
    expect(screen.getByText("What is overdue?")).toBeTruthy();
  });

  it("offers the suggestions under it, and a click sends one", async () => {
    const t = new FakeTransport();
    render(<Chat transport={t} home={<h2>Welcome</h2>} suggestions={["Summarise findings", "List vendors"]} />);
    expect(screen.getByText("Welcome")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByText("List vendors"));
    });
    expect(t.send).toHaveBeenCalledWith("List vendors", []);
  });

  it("shows suggestions alone, and `empty` when there is no home", () => {
    const { unmount } = render(<Chat transport={new FakeTransport()} suggestions={["Hi"]} empty="unused" />);
    expect(screen.getByText("Hi")).toBeTruthy();
    expect(screen.queryByText("unused")).toBeNull();
    unmount();
    render(<Chat transport={new FakeTransport()} empty="Ask away" />);
    expect(screen.getByText("Ask away")).toBeTruthy();
  });
});

describe("turning parts off", () => {
  it("draws every part by default", () => {
    const t = new FakeTransport();
    render(<Chat transport={t} />);
    t.emit(...THINK_AND_CALL);
    expect(screen.getByText(/thinking…/)).toBeTruthy();
    expect(screen.getByText("search_docs")).toBeTruthy();
    expect(screen.getByLabelText("Attach files")).toBeTruthy();
    expect(screen.getByLabelText("Stop")).toBeTruthy();
  });

  it("hides thinking and tool cards, and takes no row for them", () => {
    const t = new FakeTransport();
    render(<Chat transport={t} features={{ thinking: false, toolCards: false }} />);
    t.emit(...THINK_AND_CALL);
    expect(screen.queryByText(/thinking…/)).toBeNull();
    expect(screen.queryByText("search_docs")).toBeNull();
    expect(screen.getByText("The answer")).toBeTruthy();
    expect(screen.getAllByTestId("row")).toHaveLength(1);
  });

  it("keeps a host's own tool drawing with tool cards off", () => {
    const t = new FakeTransport();
    render(
      <Chat
        transport={t}
        features={{ toolCards: false }}
        renderTool={{ search_docs: (call) => <p>Searched for {call.args}</p> }}
      />,
    );
    t.emit(...THINK_AND_CALL);
    expect(screen.getByText("Searched for q=x")).toBeTruthy();
  });

  it("hides the attach button, even when the transport uploads", () => {
    render(<Chat transport={new FakeTransport()} features={{ attachments: false }} />);
    expect(screen.queryByLabelText("Attach files")).toBeNull();
  });

  it("with Stop off, shows a disabled Send while running and Esc does nothing", async () => {
    const t = new FakeTransport();
    render(<Chat transport={t} features={{ stop: false }} />);
    t.emit({ type: "run_started", run_id: "r1" });
    expect(screen.queryByLabelText("Stop")).toBeNull();
    expect((screen.getByLabelText("Send") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Escape" });
    expect(t.cancel).not.toHaveBeenCalled();
  });

  it("hides Retry on a cut-off reply", () => {
    const t = new FakeTransport();
    render(<Chat transport={t} features={{ retry: false }} />);
    t.emit({ type: "content_delta", text: "half" }, { type: "run_error", error: "provider down" });
    expect((screen.getByText("Retry").closest("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("hides plans", () => {
    const t = new FakeTransport();
    render(<Chat transport={t} features={{ plans: false }} />);
    t.emit({ type: "push_notification", channel: "plan_submitted", payload: { plan: "Do it", run_id: "r1" } });
    expect(screen.queryByText("Do it")).toBeNull();
    expect(screen.queryAllByTestId("row")).toHaveLength(0);
  });

  it("hides the thread list as hideThreads does", () => {
    const t = Object.assign(new FakeTransport(), { listThreads: vi.fn(async () => []) });
    const { container } = render(<Chat transport={t} features={{ threads: false }} />);
    expect(container.querySelector(".igni-chat-threads")).toBeNull();
    expect(t.listThreads).not.toHaveBeenCalled();
  });

  it("hides the copy button and highlighting in code", () => {
    const code = "```python\nprint('hi')\n```";
    const { container, rerender } = render(<ChatMarkdown text={code} />);
    expect(screen.getByLabelText("Copy code")).toBeTruthy();
    expect(container.querySelector(".hljs")).not.toBeNull();
    rerender(
      <ChatFeaturesContext.Provider value={chatFeatures({ copy: false, highlight: false })}>
        <ChatMarkdown text={code} />
      </ChatFeaturesContext.Provider>,
    );
    expect(screen.queryByLabelText("Copy code")).toBeNull();
    expect(container.querySelector(".hljs")).toBeNull();
  });

  it("hides them in a row drawn on its own, under the host's switches", () => {
    const off = chatFeatures({ thinking: false, toolCards: false, plans: false });
    const tool = { kind: "tool", id: 2, runId: "r1", name: "search_docs", args: "", status: "done", result: "", isError: false, diffRows: null } as const;
    const { container } = render(
      <ChatFeaturesContext.Provider value={off}>
        <ChatItemView item={{ kind: "thinking", id: 1, text: "hm" }} />
        <ChatItemView item={tool} />
        <ChatItemView item={{ kind: "plan", id: 3, runId: "r1", plan: "Do it", state: "pending", tasks: [] }} />
      </ChatFeaturesContext.Provider>,
    );
    expect(container.textContent).toBe("");
  });

  it("leaves rows drawn on their own as they were", () => {
    render(<ChatItemView item={{ kind: "thinking", id: 1, text: "hm" }} />);
    expect(screen.getByText(/thinking…/)).toBeTruthy();
  });

  it("starts from every part on", () => {
    expect(chatFeatures()).toBe(ALL_FEATURES);
    expect(chatFeatures({ copy: false })).toEqual({ ...ALL_FEATURES, copy: false });
    expect(Object.values(ALL_FEATURES).every(Boolean)).toBe(true);
  });
});

describe("the composer's own controls", () => {
  it("draws the host's controls either side of the text", () => {
    render(
      <Composer
        running={false}
        onSend={() => {}}
        onStop={() => {}}
        start={<button type="button">Mode</button>}
        end={<button type="button">Voice</button>}
      />,
    );
    const order = [...document.querySelectorAll(".composer-bar > *")].map(
      (el) => el.getAttribute("aria-label") ?? el.textContent,
    );
    expect(order).toEqual(["Mode", "Message", "Voice", "Send"]);
  });

  it("passes them through <Chat>", () => {
    render(<Chat transport={new FakeTransport()} composerStart={<span>left</span>} composerEnd={<span>right</span>} />);
    expect(screen.getByText("left")).toBeTruthy();
    expect(screen.getByText("right")).toBeTruthy();
  });
});

describe("the theme tokens", () => {
  it("writes the tokens given on the chat's root, and only those", () => {
    const { container } = render(
      <Chat transport={new FakeTransport()} tokens={{ accent: "#0a66ff", density: 0.85, font: "" }} className="mine" />,
    );
    const root = container.querySelector(".igni-chat") as HTMLElement;
    expect(root.classList.contains("mine")).toBe(true);
    expect(root.style.getPropertyValue("--igni-chat-accent")).toBe("#0a66ff");
    expect(root.style.getPropertyValue("--igni-chat-density")).toBe("0.85");
    expect(root.style.getPropertyValue("--igni-chat-font")).toBe("");
    expect(tokenStyle()).toBeUndefined();
    expect(tokenStyle({})).toBeUndefined();
    expect(tokenStyle({ font: "" })).toBeUndefined();
  });

  it("every token is read by chat.css, in both themes where it is a colour", () => {
    const css = readFileSync(resolve(__dirname, "../chat.css"), "utf-8");
    const light = css.slice(css.indexOf('.igni-chat[data-theme="light"]'), css.indexOf("/* The styled default's own layout. */"));
    for (const property of Object.values(TOKEN_PROPERTIES)) {
      expect(css, property).toContain(`var(${property}`);
    }
    for (const colour of ["bg", "surface", "raised", "text", "muted", "faint", "border", "success", "danger", "accent"] as const) {
      expect(light, colour).toContain(`var(${TOKEN_PROPERTIES[colour]}`);
    }
  });

  it("draws every font of the layout from the font tokens", () => {
    const css = readFileSync(resolve(__dirname, "../chat.css"), "utf-8");
    const layout = css.slice(css.indexOf("/* The styled default's own layout. */"));
    expect(layout).not.toMatch(/font-family: (?!var\()/);
  });
});
