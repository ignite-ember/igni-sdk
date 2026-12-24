// @vitest-environment jsdom
/**
 * What the end-to-end run against a real igni found, held here over a fake
 * transport that answers in the orders a real backend does: an edit refused
 * before the approve call returns, a thread switch still in flight when the
 * person types, and a thread list that has to be read again after a run.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-virtuoso", async () => {
  const { forwardRef } = await import("react");
  return {
    Virtuoso: forwardRef(function Virtuoso(
      { data, itemContent, components }: { data: unknown[]; itemContent: (i: number, item: unknown) => ReactNode; components?: { Footer?: () => ReactNode } },
      _ref,
    ) {
      return (
        <div>
          {data.map((item, i) => (
            <div key={i}>{itemContent(i, item)}</div>
          ))}
          {components?.Footer ? <components.Footer /> : null}
        </div>
      );
    }),
  };
});

import { Chat } from "./Chat.js";
import type { ChatEvent } from "./events.js";
import type { ChatTransport } from "./transport.js";
import { useChat } from "./useChat.js";

afterEach(cleanup);

class Backend implements ChatTransport {
  listener: ((event: ChatEvent) => void) | null = null;
  send = vi.fn(async () => {});
  approve = vi.fn(async () => {});
  cancel = vi.fn(async () => {});
  retry = vi.fn(async () => {});
  upload = vi.fn(async (file: File) => ({ name: file.name, path: file.name }));
  listThreads = vi.fn(async () => [{ session_id: "s1", name: "First" }]);
  openThread = vi.fn(async () => []);
  newThread = vi.fn(async () => ({ session_id: "s-new" }));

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

const editable = {
  type: "run_paused" as const,
  run_id: "r1",
  requirements: [{ requirement_id: "q1", tool_name: "run_shell_command", tool_args: { command: "touch a" }, editable: true }],
};

async function allowWithChanges(command: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /Edit the arguments/ }));
  });
  fireEvent.change(screen.getByRole("group", { name: "Change the arguments" }).querySelector("input, textarea")!, {
    target: { value: command },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Allow with changes" }));
  });
}

describe("an approval answered against a real backend", () => {
  it("waits again with igni's reason when the edit is refused before the approve call returns", async () => {
    const t = new Backend();
    // igni's refusal reaches the page while the page's own approve is still in flight.
    t.approve.mockImplementation(async () => {
      t.listener?.({ type: "error", code: "edit_refused", text: "deny rule 'Bash(curl *)' matched" });
    });
    render(<Chat transport={t} hideThreads />);
    t.emit(editable);
    await allowWithChanges("curl https://example.invalid");
    expect(screen.getByText(/Your changes were not accepted: deny rule/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Allow once" })).toBeTruthy();
    expect(screen.queryByText("Answered")).toBeNull();
  });

  it("shows the card answered as soon as the answer is sent", async () => {
    const t = new Backend();
    let reply!: () => void;
    t.approve.mockImplementation(() => new Promise<void>((resolve) => (reply = resolve)));
    render(<Chat transport={t} hideThreads />);
    t.emit({ type: "run_paused", run_id: "r1", requirements: [{ requirement_id: "q1", tool_name: "bash" }] });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Allow once" }));
    });
    expect(screen.getByText("Answered")).toBeTruthy();
    await act(async () => reply());
    expect(screen.getByText("Answered")).toBeTruthy();
  });

  it("waits again when the backend refuses the answer", async () => {
    const t = new Backend();
    t.approve.mockRejectedValueOnce(new Error("You may not answer these tool calls."));
    render(<Chat transport={t} hideThreads />);
    t.emit({ type: "run_paused", run_id: "r1", requirements: [{ requirement_id: "q1", tool_name: "bash" }] });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Allow once" }));
    });
    expect(screen.getByRole("button", { name: "Allow once" })).toBeTruthy();
    expect(screen.getByText("You may not answer these tool calls.")).toBeTruthy();
  });
});

describe("a new conversation", () => {
  it("is offered only when the transport can start one", async () => {
    const t = new Backend();
    const { unmount } = render(<Chat transport={t} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "New conversation" })).toBeTruthy());
    unmount();
    const plain = new Backend();
    (plain as Partial<Backend>).newThread = undefined;
    render(<Chat transport={plain} />);
    await waitFor(() => expect(screen.getByText("First")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "New conversation" })).toBeNull();
  });

  it("clears the conversation at once and lists the threads again", async () => {
    const t = new Backend();
    render(<Chat transport={t} />);
    await waitFor(() => expect(screen.getByText("First")).toBeTruthy());
    t.emit({ type: "content_delta", text: "an old answer" });
    expect(screen.getByText("an old answer")).toBeTruthy();
    t.listThreads.mockResolvedValue([
      { session_id: "s-new", name: "Untitled" },
      { session_id: "s1", name: "First" },
    ]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "New conversation" }));
    });
    expect(t.newThread).toHaveBeenCalledOnce();
    expect(screen.queryByText("an old answer")).toBeNull();
    await waitFor(() => expect(screen.getByText("Untitled")).toBeTruthy());
    expect(screen.getByText("Untitled").closest("button")?.getAttribute("aria-current")).toBe("true");
  });

  it("sends a prompt typed while the switch is in flight to the new thread, after it", async () => {
    const t = new Backend();
    const order: string[] = [];
    let switched!: () => void;
    t.newThread.mockImplementation(
      () => new Promise((resolve) => (switched = () => (order.push("switched"), resolve({ session_id: "s-new" })))),
    );
    t.send.mockImplementation(async () => void order.push("sent"));
    render(<Chat transport={t} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "New conversation" })).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "New conversation" }));
    });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Send"));
    });
    expect(t.send).not.toHaveBeenCalled();
    expect(screen.getByText("hello")).toBeTruthy();
    await act(async () => switched());
    await waitFor(() => expect(order).toEqual(["switched", "sent"]));
    expect(screen.getByText("hello")).toBeTruthy();
  });

  it("sends a prompt typed while another thread is opening after it has opened", async () => {
    const t = new Backend();
    const order: string[] = [];
    let opened!: () => void;
    t.openThread.mockImplementation(() => new Promise((resolve) => (opened = () => (order.push("opened"), resolve([])))));
    t.send.mockImplementation(async () => void order.push("sent"));
    render(<Chat transport={t} />);
    await waitFor(() => expect(screen.getByText("First")).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByText("First"));
    });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "there" } });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Send"));
    });
    expect(t.send).not.toHaveBeenCalled();
    await act(async () => opened());
    await waitFor(() => expect(order).toEqual(["opened", "sent"]));
  });
});

describe("the thread list", () => {
  it("is read again when a run ends, so a first conversation appears", async () => {
    const t = new Backend();
    t.listThreads.mockResolvedValueOnce([]);
    render(<Chat transport={t} />);
    await waitFor(() => expect(screen.getByText("No conversations yet")).toBeTruthy());
    expect(t.listThreads).toHaveBeenCalledTimes(1);
    t.emit({ type: "run_started", run_id: "r1" });
    t.emit({ type: "content_delta", text: "hi" });
    expect(t.listThreads).toHaveBeenCalledTimes(1);
    t.emit({ type: "run_completed", run_id: "r1" });
    await waitFor(() => expect(screen.getByText("First")).toBeTruthy());
    expect(t.listThreads).toHaveBeenCalledTimes(2);
  });

  it("keeps a prompt typed while another thread is opening on screen, under that thread's turns", async () => {
    const t = new Backend();
    let opened!: () => void;
    t.openThread.mockImplementation(
      () => new Promise((resolve) => (opened = () => resolve([{ role: "user", content: "an earlier question" }] as never))),
    );
    render(<Chat transport={t} />);
    await waitFor(() => expect(screen.getByText("First")).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByText("First"));
    });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "there" } });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Send"));
    });
    await act(async () => opened());
    await waitFor(() => expect(t.send).toHaveBeenCalledOnce());
    expect(screen.getByText("an earlier question")).toBeTruthy();
    expect(screen.getAllByText("there")).toHaveLength(1);
  });

  it("goes back to the open thread when a new one is refused, and sends nothing to it", async () => {
    const t = new Backend();
    let refuse!: () => void;
    t.newThread.mockImplementation(() => new Promise((_, reject) => (refuse = () => reject(new Error("no room")))));
    render(<Chat transport={t} />);
    await waitFor(() => expect(screen.getByText("First")).toBeTruthy());
    t.emit({ type: "content_delta", text: "an old answer" });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "New conversation" }));
    });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Send"));
    });
    await act(async () => refuse());
    await waitFor(() => expect(screen.getByText("an old answer")).toBeTruthy());
    expect(screen.getByText("no room")).toBeTruthy();
    expect(screen.getAllByText("hello")).toHaveLength(1);
    expect(screen.getByText(/message was not sent/)).toBeTruthy();
    expect(t.send).not.toHaveBeenCalled();
  });

  it("opens one thread at a time, so the last one asked for is the one shown", async () => {
    const t = new Backend();
    const settle: (() => void)[] = [];
    t.listThreads.mockResolvedValue([
      { session_id: "s1", name: "First" },
      { session_id: "s2", name: "Second" },
    ]);
    t.openThread.mockImplementation((async (id: string) => {
      await new Promise<void>((resolve) => settle.push(resolve));
      return [{ role: "user", content: `from ${id}` }];
    }) as never);
    render(<Chat transport={t} />);
    await waitFor(() => expect(screen.getByText("Second")).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByText("First"));
      fireEvent.click(screen.getByText("Second"));
    });
    expect(settle).toHaveLength(1);
    await act(async () => settle[0]!());
    await waitFor(() => expect(settle).toHaveLength(2));
    await act(async () => settle[1]!());
    await waitFor(() => expect(screen.getByText("from s2")).toBeTruthy());
    expect(screen.getByText("Second").closest("button")?.getAttribute("aria-current")).toBe("true");
  });

  describe("through useChat", () => {
    /** Each switch waits until it is settled by hand, in the order the backend got them. */
    function slow() {
      const t = new Backend();
      const calls: string[] = [];
      const settle: ((error?: string) => void)[] = [];
      const wait = <T,>(answer: T) =>
        new Promise<T>((resolve, reject) => settle.push((error) => (error ? reject(new Error(error)) : resolve(answer))));
      t.openThread.mockImplementation(((id: string) => (calls.push(`open ${id}`), wait([{ role: "user", content: `in ${id}` }]))) as never);
      t.newThread.mockImplementation(() => (calls.push("new"), wait({ session_id: "s-new" })));
      t.send.mockImplementation((async (text: string) => void calls.push(`send ${text}`)) as never);
      t.retry.mockImplementation((async (text: string) => void calls.push(`retry ${text}`)) as never);
      t.cancel.mockImplementation(async () => void calls.push("cancel"));
      const { result } = renderHook(() => useChat(t));
      const texts = () => result.current.state.items.map((it) => ("text" in it ? it.text : it.kind));
      return { t, calls, settle, chat: result, texts };
    }

    it("sends each prompt to the thread it was typed for", async () => {
      const { calls, settle, chat, texts } = slow();
      await act(async () => {
        void chat.current.openThread("a");
        void chat.current.send("for a");
        void chat.current.openThread("b");
        void chat.current.send("for b");
      });
      expect(calls).toEqual(["open a"]);
      await act(async () => settle[0]!());
      expect(calls).toEqual(["open a", "send for a", "open b"]);
      await act(async () => settle[1]!());
      expect(calls).toEqual(["open a", "send for a", "open b", "send for b"]);
      expect(texts()).toEqual(["in b", "for b"]);
      expect(chat.current.threadId).toBe("b");
    });

    it("tries again, and stops, only once the switch is over", async () => {
      const { calls, settle, chat } = slow();
      await act(async () => void chat.current.send("hi"));
      await act(async () => {
        void chat.current.openThread("a");
        void chat.current.retry();
        void chat.current.stop();
      });
      expect(calls).toEqual(["send hi", "open a"]);
      await act(async () => settle[0]!());
      expect(calls).toEqual(["send hi", "open a", "retry hi", "cancel"]);
    });

    it("stops the run on screen at once when nothing was typed since", async () => {
      const { calls, chat } = slow();
      await act(async () => void chat.current.openThread("a"));
      await act(async () => void chat.current.stop());
      expect(calls).toEqual(["open a", "cancel"]);
    });

    it("keeps what the open thread said meanwhile, and its run going, when a new one is refused", async () => {
      const { t, settle, chat, texts } = slow();
      await act(async () => void chat.current.openThread("a"));
      await act(async () => settle[0]!());
      t.emit({ type: "run_started", run_id: "r1" }, { type: "content_delta", text: "one " });
      await act(async () => void chat.current.newThread());
      expect(texts()).toEqual([]);
      expect(chat.current.threadId).toBeNull();
      t.emit({ type: "content_delta", text: "two" });
      expect(texts()).toEqual([]);
      await act(async () => settle[1]!("no room"));
      expect(texts()).toEqual(["in a", "one two", "no room"]);
      expect(chat.current.state.running).toBe(true);
      expect(chat.current.threadId).toBe("a");
    });

    it("goes on to the next thread when one of two switches is refused", async () => {
      const { settle, chat, texts } = slow();
      await act(async () => {
        void chat.current.openThread("a");
        void chat.current.openThread("b");
      });
      await act(async () => settle[0]!("gone"));
      await act(async () => settle[1]!());
      expect(texts()).toEqual(["in b"]);
      expect(chat.current.threadId).toBe("b");
    });
  });
});
