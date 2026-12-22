// @vitest-environment jsdom
/**
 * The components over a fake transport: tool and approval slots, the default
 * approval card's answers, the composer (send, stop, attachments), and
 * switching threads.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Virtuoso measures the page to choose what to draw, and jsdom has no layout:
// here every row is drawn.
const scrolled = vi.hoisted(() => ({ toIndex: [] as unknown[], follow: [] as unknown[] }));
vi.mock("react-virtuoso", async () => {
  const { forwardRef, useEffect, useImperativeHandle, useRef } = await import("react");
  return {
    Virtuoso: forwardRef(function Virtuoso(
      {
        data,
        itemContent,
        components,
        followOutput,
        scrollerRef,
      }: {
        data: unknown[];
        itemContent: (i: number, item: unknown) => ReactNode;
        components?: { Footer?: () => ReactNode };
        followOutput?: unknown;
        scrollerRef?: (el: HTMLElement | null) => void;
      },
      ref,
    ) {
      useImperativeHandle(ref, () => ({ scrollToIndex: (to: unknown) => scrolled.toIndex.push(to) }));
      scrolled.follow.push(followOutput);
      // A scroller 1000px tall in a 400px window, at its end.
      const scroller = useRef<HTMLDivElement>(null);
      useEffect(() => {
        const el = scroller.current!;
        Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 1000 });
        Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 400 });
        el.scrollTop = 600;
        scrollerRef?.(el);
        return () => scrollerRef?.(null);
      }, []);
      return (
        <div ref={scroller}>
          <button
            type="button"
            onClick={(e) => {
              const el = (e.currentTarget.parentElement as HTMLElement);
              fireEvent.wheel(el, { deltaY: -300 });
              el.scrollTop = 300;
              fireEvent.scroll(el);
            }}
          >
            scroll away
          </button>
          {data.map((item, i) => (
            <div key={i}>{itemContent(i, item)}</div>
          ))}
          {components?.Footer ? <components.Footer /> : null}
        </div>
      );
    }),
  };
});

import { ApprovalCard } from "./items/ApprovalCard.js";
import { Chat } from "./Chat.js";
import { ChatItemView } from "./ChatItemView.js";
import { Composer } from "./Composer.js";
import type { ChatEvent } from "./events.js";
import type { ApprovalItem, ToolItem } from "./model.js";
import type { ChatTransport } from "./transport.js";

afterEach(cleanup);

class FakeTransport implements ChatTransport {
  listener: ((event: ChatEvent) => void) | null = null;
  send = vi.fn(async () => {});
  approve = vi.fn(async () => {});
  cancel = vi.fn(async () => {});
  retry = vi.fn(async () => {});
  upload = vi.fn(async (file: File) => ({ name: file.name, path: `attachment:${file.name}` }));
  listThreads = vi.fn(async () => [
    { session_id: "s1", name: "Q3 risks" },
    { session_id: "s2", summary: "Vendor review", has_paused_run: true },
  ]);
  openThread = vi.fn(async (id: string) => [
    { role: "user", content: `opened ${id}` },
    { role: "assistant", content: "earlier answer" },
  ]);
  decidePlan = vi.fn(async () => {});

  subscribe(onEvent: (event: ChatEvent) => void) {
    this.listener = onEvent;
    return () => {
      this.listener = null;
    };
  }

  emit(...events: ChatEvent[]) {
    act(() => events.forEach((e) => this.listener?.(e)));
  }
}

const tool: ToolItem = {
  kind: "tool",
  id: 1,
  runId: "r1",
  name: "preview_changes",
  args: "42 records",
  status: "done",
  result: "{}",
  isError: false,
  diffRows: null,
};

const approval: ApprovalItem = {
  kind: "approval",
  id: 2,
  runId: "r1",
  state: "pending",
  resolved: [],
  requirements: [
    { requirement_id: "q1", tool_name: "bulk_update", friendly_name: "Update records", details: "Changes 42 risks" },
    { requirement_id: "q2", tool_name: "notify" },
  ],
};

describe("slots", () => {
  it("draws a tool's result with the host's renderer, and the default card otherwise", () => {
    const { rerender } = render(
      <ChatItemView item={tool} slots={{ renderTool: { preview_changes: (call) => <p>Preview of {call.args}</p> } }} />,
    );
    expect(screen.getByText("Preview of 42 records")).toBeTruthy();
    rerender(<ChatItemView item={{ ...tool, name: "other" }} slots={{}} />);
    expect(screen.getByText("other")).toBeTruthy();
  });

  it("falls back to the default card when the host's renderer draws nothing", () => {
    render(<ChatItemView item={tool} slots={{ renderTool: { preview_changes: () => null } }} />);
    expect(screen.getByText("preview_changes")).toBeTruthy();
  });

  it("draws approvals with the host's card, answering through it", () => {
    const onApprove = vi.fn();
    render(
      <ChatItemView
        item={approval}
        slots={{
          onApprove,
          renderApproval: ({ item, onDecide }) => (
            <button type="button" onClick={() => onDecide([{ requirement_id: "q1", action: "confirm", choice: "once" }])}>
              Mine: {item.requirements.length}
            </button>
          ),
        }}
      />,
    );
    fireEvent.click(screen.getByText("Mine: 2"));
    expect(onApprove).toHaveBeenCalledWith(2, "r1", [{ requirement_id: "q1", action: "confirm", choice: "once" }]);
  });

  it("draws a Visualize card only through its slot", () => {
    const viz = { kind: "visualization" as const, id: 3, specId: "v", spec: {}, title: "T", sourceAgent: "visualizer" };
    const { container, rerender } = render(<ChatItemView item={viz} />);
    expect(container.textContent).toBe("");
    rerender(<ChatItemView item={viz} slots={{ renderVisualization: (item) => <span>viz {item.title}</span> }} />);
    expect(screen.getByText("viz T")).toBeTruthy();
  });
});

describe("the approval card", () => {
  it("steps through each call and sends every answer at once", () => {
    const onDecide = vi.fn();
    render(<ApprovalCard item={approval} onDecide={onDecide} />);
    expect(screen.getByText(/Allow Update records\?/)).toBeTruthy();
    expect(screen.getByText("Changes 42 risks")).toBeTruthy();
    fireEvent.click(screen.getByText("Always allow"));
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.getByText(/Allow notify\?/)).toBeTruthy();
    fireEvent.click(screen.getByText("Reject"));
    expect(onDecide).toHaveBeenCalledWith([
      { requirement_id: "q1", action: "confirm", choice: "always" },
      { requirement_id: "q2", action: "reject", choice: "once" },
    ]);
  });

  it("offers no answers once answered or withdrawn", () => {
    render(<ApprovalCard item={{ ...approval, state: "withdrawn" }} onDecide={vi.fn()} />);
    expect(screen.getByText("No longer waiting")).toBeTruthy();
    expect(screen.queryByText("Allow once")).toBeNull();
  });
});

describe("the composer", () => {
  it("sends on Enter and clears, keeps Shift+Enter, and sends nothing empty", () => {
    const onSend = vi.fn();
    render(<Composer running={false} onSend={onSend} onStop={vi.fn()} />);
    const box = screen.getByLabelText("Message");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: " hello " } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("hello", []);
    expect((box as HTMLTextAreaElement).value).toBe("");
  });

  it("shows Stop while running, and Esc stops", () => {
    const onStop = vi.fn();
    render(<Composer running onSend={vi.fn()} onStop={onStop} />);
    fireEvent.click(screen.getByLabelText("Stop"));
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Escape" });
    expect(onStop).toHaveBeenCalledTimes(2);
    expect(screen.queryByLabelText("Send")).toBeNull();
  });

  it("attaches files through upload, lets one go, and sends the rest", async () => {
    const onSend = vi.fn();
    const onUpload = vi.fn(async (file: File) => ({ name: file.name, path: `attachment:${file.name}` }));
    render(<Composer running={false} onSend={onSend} onStop={vi.fn()} onUpload={onUpload} />);
    const input = screen.getByTestId("composer-file");
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(["a"], "a.csv"), new File(["b"], "b.pdf")] } });
    });
    expect(screen.getByText("a.csv")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Remove b.pdf"));
    fireEvent.click(screen.getByLabelText("Send"));
    expect(onSend).toHaveBeenCalledWith("", [{ name: "a.csv", path: "attachment:a.csv" }]);
  });

  it("says when a file could not be attached", async () => {
    const onUpload = vi.fn(async () => {
      throw new Error("too large");
    });
    render(<Composer running={false} onSend={vi.fn()} onStop={vi.fn()} onUpload={onUpload} />);
    await act(async () => {
      fireEvent.change(screen.getByTestId("composer-file"), { target: { files: [new File(["a"], "big.zip")] } });
    });
    expect(screen.getByRole("alert").textContent).toContain("big.zip could not be attached: too large");
  });
});

describe("<Chat>", () => {
  it("sends, streams the reply, stops, and retries", async () => {
    const t = new FakeTransport();
    render(<Chat transport={t} hideThreads />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Summarise" } });
    fireEvent.click(screen.getByLabelText("Send"));
    expect(t.send).toHaveBeenCalledWith("Summarise", []);
    expect(screen.getByText("Summarise")).toBeTruthy();
    t.emit({ type: "run_started", run_id: "r1" }, { type: "content_delta", text: "Partial" });
    expect(screen.getByText("Partial")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Stop"));
    });
    expect(t.cancel).toHaveBeenCalled();
    expect(screen.getByText("Run cancelled")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByText("Retry"));
    });
    expect(t.retry).toHaveBeenCalledWith("Summarise");
  });

  it("answers an approval through the transport and marks it answered", async () => {
    const t = new FakeTransport();
    render(<Chat transport={t} hideThreads />);
    t.emit({ type: "run_paused", run_id: "r1", requirements: [{ requirement_id: "q1", tool_name: "bash" }] });
    await act(async () => {
      fireEvent.click(screen.getByText("Allow once"));
    });
    expect(t.approve).toHaveBeenCalledWith("r1", [{ requirement_id: "q1", action: "confirm", choice: "once" }]);
    expect(screen.getByText("Answered")).toBeTruthy();
  });

  it("lists threads and opens one with its history", async () => {
    const t = new FakeTransport();
    render(<Chat transport={t} />);
    await waitFor(() => expect(screen.getByText("Q3 risks")).toBeTruthy());
    expect(screen.getByText("Waiting on you")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByText("Vendor review"));
    });
    expect(t.openThread).toHaveBeenCalledWith("s2");
    expect(screen.getByText("opened s2")).toBeTruthy();
    expect(screen.getByText("earlier answer")).toBeTruthy();
    expect(screen.getByText("Vendor review").closest("button")?.getAttribute("aria-current")).toBe("true");
  });

  it("says a failed send as an error", async () => {
    const t = new FakeTransport();
    t.send.mockRejectedValueOnce(new Error("backend down"));
    render(<Chat transport={t} hideThreads />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hi" } });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Send"));
    });
    expect(screen.getByText("backend down")).toBeTruthy();
    expect(screen.getByLabelText("Send")).toBeTruthy();
  });

  it("says a refused approval and keeps the card waiting", async () => {
    const t = new FakeTransport();
    t.approve.mockRejectedValueOnce(new Error("You may not answer these tool calls."));
    render(<Chat transport={t} hideThreads />);
    t.emit({ type: "run_paused", run_id: "r1", requirements: [{ requirement_id: "q1", tool_name: "bash" }] });
    await act(async () => {
      fireEvent.click(screen.getByText("Allow once"));
    });
    expect(screen.getByText("You may not answer these tool calls.")).toBeTruthy();
    expect(screen.getByText("Allow once")).toBeTruthy();
    expect(screen.queryByText("Answered")).toBeNull();
  });

  it("says a refused stop and keeps the run going", async () => {
    const t = new FakeTransport();
    t.cancel.mockRejectedValueOnce(new Error("Only an approver may end this run."));
    render(<Chat transport={t} hideThreads />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "go" } });
    fireEvent.click(screen.getByLabelText("Send"));
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Stop"));
    });
    expect(screen.getByText("Only an approver may end this run.")).toBeTruthy();
    expect(screen.getByLabelText("Stop")).toBeTruthy();
  });

  it("says a failed retry, and retries nothing before a first prompt", async () => {
    const t = new FakeTransport();
    render(<Chat transport={t} hideThreads />);
    t.emit({ type: "content_delta", text: "half" }, { type: "run_error", error: "provider down" });
    await act(async () => {
      fireEvent.click(screen.getByText("Retry"));
    });
    expect(t.retry).not.toHaveBeenCalled();
    cleanup();
    const u = new FakeTransport();
    u.retry.mockRejectedValueOnce(new Error("still down"));
    render(<Chat transport={u} hideThreads />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hi" } });
    fireEvent.click(screen.getByLabelText("Send"));
    u.emit({ type: "content_delta", text: "half" }, { type: "run_error", error: "provider down" });
    await act(async () => {
      fireEvent.click(screen.getByText("Retry"));
    });
    expect(u.retry).toHaveBeenCalledWith("hi");
    expect(screen.getByText("still down")).toBeTruthy();
  });

  it("says a thread list that could not be read", async () => {
    const t = new FakeTransport();
    t.listThreads.mockRejectedValueOnce(new Error("no thread list"));
    render(<Chat transport={t} />);
    await waitFor(() => expect(screen.getByText("no thread list")).toBeTruthy());
  });

  it("says a thread that could not be opened, and stays where it was", async () => {
    const t = new FakeTransport();
    t.openThread.mockRejectedValueOnce(new Error("no such thread"));
    render(<Chat transport={t} />);
    await waitFor(() => expect(screen.getByText("Q3 risks")).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByText("Q3 risks"));
    });
    expect(screen.getByText("no such thread")).toBeTruthy();
    expect(screen.getByText("Q3 risks").closest("button")?.getAttribute("aria-current")).toBeNull();
  });

  it("has no thread list when the transport lists none", () => {
    const t = new FakeTransport();
    const bare: ChatTransport = {
      subscribe: t.subscribe.bind(t),
      send: t.send,
      approve: t.approve,
      cancel: t.cancel,
      retry: t.retry,
      upload: t.upload,
    };
    render(<Chat transport={bare} />);
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("decides a plan through the transport", async () => {
    const t = new FakeTransport();
    render(<Chat transport={t} hideThreads />);
    t.emit({ type: "push_notification", channel: "plan_submitted", payload: { plan: "Do it", run_id: "r1" } });
    await act(async () => {
      fireEvent.click(screen.getByText(/Approve &/));
    });
    expect(t.decidePlan).toHaveBeenCalledWith("r1", "approve");
  });

  it("follows the end only while there, and jumps back to it", () => {
    const t = new FakeTransport();
    render(<Chat transport={t} hideThreads />);
    t.emit({ type: "content_delta", text: "a reply" });
    // Virtuoso's own following stays off: it follows from a stale idea of the bottom.
    expect(new Set(scrolled.follow)).toEqual(new Set([false]));
    expect(screen.queryByLabelText("Jump to the end")).toBeNull();
    fireEvent.click(screen.getByText("scroll away"));
    fireEvent.click(screen.getByLabelText("Jump to the end"));
    expect(scrolled.toIndex.at(-1)).toEqual({ index: 0, align: "end", behavior: "auto" });
    expect(screen.queryByLabelText("Jump to the end")).toBeNull();
  });

  it("shows what it is given while the conversation is empty", () => {
    render(<Chat transport={new FakeTransport()} hideThreads empty="Ask about this project" />);
    expect(screen.getByText("Ask about this project")).toBeTruthy();
  });

  it("shows it is working under the last row", () => {
    const t = new FakeTransport();
    render(<Chat transport={t} hideThreads />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "go" } });
    fireEvent.click(screen.getByLabelText("Send"));
    expect(screen.getByText("Working")).toBeTruthy();
  });

  it("stops listening when it goes", () => {
    const t = new FakeTransport();
    const { unmount } = render(<Chat transport={t} hideThreads />);
    expect(t.listener).not.toBeNull();
    unmount();
    expect(t.listener).toBeNull();
  });
});
