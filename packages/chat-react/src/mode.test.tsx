// @vitest-environment jsdom
// The permission mode switcher: what it offers, the policy's lock, a refusal,
// the host's default and a host-held mode.

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Chat } from "./Chat.js";
import type { ChatEvent } from "./events.js";
import { DEFAULT_MODES, lockedOut, lockedText, modeLabel, pickable, refusedText, type ModeState } from "./modes.js";
import { ModeSwitch } from "./ModeSwitch.js";
import { ScheduleForm } from "./schedules/ScheduleForm.js";
import type { ChatTransport } from "./transport.js";

afterEach(cleanup);

const state = (mode: string, allowed = ["default", "plan", "bypassPermissions", "dontAsk"], locked_by: ModeState["locked_by"] = null): ModeState => ({
  mode,
  allowed,
  locked_by,
});

describe("the modes", () => {
  it("are named Ask, Auto and Strict, with Plan and Accept edits", () => {
    expect(["default", "bypassPermissions", "dontAsk", "plan", "acceptEdits"].map(modeLabel)).toEqual(["Ask", "Auto", "Strict", "Plan", "Accept edits"]);
    expect(modeLabel("odd")).toBe("odd");
  });

  it("are Ask and Strict unless a host lists more, and never Unchecked", () => {
    expect(DEFAULT_MODES).toEqual(["default", "dontAsk"]);
    const all = state("default", ["default", "plan", "bypassPermissions", "dontAsk", "acceptEdits", "unchecked"]);
    expect(pickable(all).map((o) => o.value)).toEqual(["default", "dontAsk"]);
    expect(pickable(all, ["default", "bypassPermissions", "dontAsk", "plan", "acceptEdits", "unchecked"]).map((o) => o.value)).toEqual([
      "default",
      "bypassPermissions",
      "dontAsk",
      "plan",
      "acceptEdits",
    ]);
    expect(pickable(null)).toEqual([]);
  });

  it("offer what the host offers and the policy allows; the rest of the host's are locked out", () => {
    const s = state("default", ["default", "dontAsk"]);
    const host = ["default", "bypassPermissions", "dontAsk"];
    expect(pickable(s, host).map((o) => o.value)).toEqual(["default", "dontAsk"]);
    expect(lockedOut(s, host).map((o) => o.value)).toEqual(["bypassPermissions"]);
    expect(lockedOut(s).map((o) => o.value)).toEqual([]);
  });

  it("speak neutrally, never of an organisation, unless the host says otherwise", () => {
    expect(lockedText()).toBe("Not available here");
    expect(lockedText({ modeLocked: "Ask your admin" })).toBe("Ask your admin");
    expect(refusedText("bypassPermissions", "Auto is not allowed by your organisation")).toBe("Auto is not available here.");
    expect(refusedText("dontAsk", "x", { modeRefused: "No." })).toBe("No.");
    expect(refusedText("dontAsk", "the reason", { modeRefused: (m, r) => `${m}: ${r}` })).toBe("dontAsk: the reason");
  });
});

describe("the switcher", () => {
  it("shows the mode and opens a menu of the modes, the current one checked", () => {
    const onPick = vi.fn();
    render(<ModeSwitch state={state("plan")} allowedModes={["default", "bypassPermissions", "dontAsk", "plan"]} onPick={onPick} />);
    const chip = screen.getByRole("button", { name: /Permission mode: Plan/ });
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(chip);
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((i) => i.querySelector(".igni-mode-name")!.textContent)).toEqual(["Ask", "Auto", "Strict", "Plan"]);
    expect(items[3]!.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(items[3]);
    fireEvent.click(items[2]!);
    expect(onPick).toHaveBeenCalledWith("dontAsk");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it("does not send the mode already on", () => {
    const onPick = vi.fn();
    render(<ModeSwitch state={state("dontAsk")} onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: /Permission mode/ }));
    fireEvent.click(screen.getAllByRole("menuitemradio")[1]!);
    expect(onPick).not.toHaveBeenCalled();
  });

  it("lists a mode the host offers but the policy refuses as locked, in neutral words, and does not pick it", () => {
    const onPick = vi.fn();
    const { container } = render(
      <ModeSwitch state={state("default", ["default", "dontAsk"], "organisation")} allowedModes={["default", "bypassPermissions", "dontAsk"]} onPick={onPick} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Permission mode/ }));
    const auto = screen.getAllByRole("menuitemradio").find((i) => i.textContent!.startsWith("Auto"))!;
    expect(auto.getAttribute("aria-disabled")).toBe("true");
    expect(auto.textContent).toContain("Not available here");
    fireEvent.click(auto);
    expect(onPick).not.toHaveBeenCalled();
    expect(container.textContent!.toLowerCase()).not.toMatch(/organi[sz]ation|group/);
  });

  it("takes the host's words for a locked mode", () => {
    render(
      <ModeSwitch
        state={state("default", ["default"])}
        allowedModes={["default", "dontAsk"]}
        labels={{ modeLocked: "Ask your admin" }}
        onPick={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Permission mode/ }));
    expect(screen.getByRole("menu").textContent).toContain("Ask your admin");
  });

  it("moves through the pickable modes with the keys, and Escape closes the menu only", () => {
    const outer = vi.fn();
    render(
      <div onKeyDown={outer}>
        <ModeSwitch state={state("default", ["default", "plan", "dontAsk"])} allowedModes={["default", "bypassPermissions", "dontAsk", "plan"]} onPick={() => {}} />
      </div>,
    );
    const chip = screen.getByRole("button", { name: /Permission mode/ });
    fireEvent.click(chip);
    const menu = screen.getByRole("menu");
    const names = () => (document.activeElement as HTMLElement).querySelector(".igni-mode-name")!.textContent;
    expect(names()).toBe("Ask");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(names()).toBe("Strict");
    fireEvent.keyDown(menu, { key: "End" });
    expect(names()).toBe("Plan");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(names()).toBe("Ask");
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(names()).toBe("Plan");
    fireEvent.keyDown(menu, { key: "Home" });
    expect(names()).toBe("Ask");
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(chip);
    expect(outer.mock.calls.map((c) => (c[0] as KeyboardEvent).key)).not.toContain("Escape");
  });

  it("offers Ask and Strict unless the host lists more", () => {
    render(<ModeSwitch state={state("default")} onPick={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Permission mode/ }));
    expect(screen.getAllByRole("menuitemradio").map((i) => i.querySelector(".igni-mode-name")!.textContent)).toEqual(["Ask", "Strict"]);
  });

  it("says a refusal, tied to the chip", () => {
    render(<ModeSwitch state={state("default")} onPick={() => {}} refusal="Auto is not allowed" />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Auto is not allowed");
    expect(screen.getByRole("button", { name: /Permission mode/ }).getAttribute("aria-describedby")).toBe(alert.id);
  });

  it("shows nothing until the mode is known", () => {
    const { container } = render(<ModeSwitch state={null} onPick={() => {}} />);
    expect(container.textContent).toBe("");
  });
});

/** A transport with modes, as a host's backend relays them. */
function modeTransport(options: { mode?: string; allowed?: string[]; locked_by?: ModeState["locked_by"]; refuse?: string[] } = {}) {
  let mode = options.mode ?? "default";
  const allowed = options.allowed ?? ["default", "plan", "bypassPermissions", "dontAsk"];
  let listener: ((e: ChatEvent) => void) | null = null;
  let modeListener: ((s: ModeState) => void) | null = null;
  const set: string[] = [];
  const read = () => ({ mode, allowed, locked_by: options.locked_by ?? null });
  const transport: ChatTransport = {
    subscribe(cb) {
      listener = cb;
      return () => (listener = null);
    },
    send: async () => {},
    approve: async () => {},
    cancel: async () => {},
    retry: async () => {},
    upload: async (f) => ({ name: f.name, path: f.name }) as never,
    getMode: vi.fn(async () => read()),
    setMode: vi.fn(async (next: string) => {
      set.push(next);
      if (options.refuse?.includes(next) || !allowed.includes(next)) throw new Error(`${next} is not allowed by your organisation`);
      mode = next;
      return read();
    }),
    onMode(cb) {
      modeListener = cb;
      return () => (modeListener = null);
    },
  };
  return {
    transport,
    set,
    emit: (e: ChatEvent) => listener?.(e),
    elsewhere(next: string) {
      mode = next;
      modeListener?.(read());
    },
    changeQuietly(next: string) {
      mode = next;
    },
  };
}

const chip = () => screen.findByRole("button", { name: /Permission mode/ });

describe("the chat's mode", () => {
  it("is read from the transport and switched on a pick", async () => {
    const t = modeTransport();
    const onModeChange = vi.fn();
    render(<Chat transport={t.transport} onModeChange={onModeChange} />);
    fireEvent.click(await chip());
    fireEvent.click(screen.getAllByRole("menuitemradio").find((i) => i.textContent!.startsWith("Strict"))!);
    await waitFor(() => expect(screen.getByRole("button", { name: /Permission mode: Strict/ })).toBeTruthy());
    expect(t.set).toEqual(["dontAsk"]);
    expect(onModeChange).toHaveBeenCalledWith("dontAsk");
  });

  it("says igni's refusal inline and keeps the mode", async () => {
    const t = modeTransport({ refuse: ["bypassPermissions"] });
    const onModeChange = vi.fn();
    render(<Chat transport={t.transport} allowedModes={["default", "bypassPermissions", "dontAsk"]} onModeChange={onModeChange} />);
    fireEvent.click(await chip());
    fireEvent.click(screen.getAllByRole("menuitemradio").find((i) => i.textContent!.startsWith("Auto"))!);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Auto is not available here."));
    expect(screen.getByRole("button", { name: /Permission mode: Ask/ })).toBeTruthy();
    expect(onModeChange).not.toHaveBeenCalled();
  });

  it("shows igni's reason only through the host's words", async () => {
    const t = modeTransport({ refuse: ["dontAsk"] });
    render(<Chat transport={t.transport} labels={{ modeRefused: (_m, reason) => `Refused: ${reason}` }} />);
    fireEvent.click(await chip());
    fireEvent.click(screen.getAllByRole("menuitemradio").find((i) => i.textContent!.startsWith("Strict"))!);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Refused: dontAsk is not allowed by your organisation"));
  });

  it("is hidden without the transport's modes, or with features.modeSwitch off", async () => {
    const t = modeTransport();
    const { unmount } = render(<Chat transport={{ ...t.transport, getMode: undefined }} />);
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /Permission mode/ })).toBeNull();
    unmount();
    render(<Chat transport={t.transport} features={{ modeSwitch: false }} mode="dontAsk" />);
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /Permission mode/ })).toBeNull();
    expect(t.transport.getMode).not.toHaveBeenCalled();
  });

  it("is set to the host's default once, when igni allows it", async () => {
    const t = modeTransport();
    const { rerender } = render(<Chat transport={t.transport} defaultMode="dontAsk" />);
    await waitFor(() => expect(t.set).toEqual(["dontAsk"]));
    // Changed by the person, the default is not applied again.
    fireEvent.click(await chip());
    fireEvent.click(screen.getAllByRole("menuitemradio").find((i) => i.textContent!.startsWith("Ask"))!);
    await waitFor(() => expect(t.set).toEqual(["dontAsk", "default"]));
    rerender(<Chat transport={t.transport} defaultMode="dontAsk" />);
    await act(async () => {});
    expect(t.set).toEqual(["dontAsk", "default"]);
  });

  it("does not set a default the policy or the host's modes refuse", async () => {
    const t = modeTransport({ allowed: ["default", "plan"] });
    render(<Chat transport={t.transport} defaultMode="dontAsk" />);
    await chip();
    await act(async () => {});
    expect(t.set).toEqual([]);
    cleanup();
    const u = modeTransport();
    render(<Chat transport={u.transport} defaultMode="bypassPermissions" />);
    await chip();
    await act(async () => {});
    expect(u.set).toEqual([]);
  });

  it("follows a host that holds the mode: a pick is the host's to apply", async () => {
    const t = modeTransport();
    const onModeChange = vi.fn();
    const host = ["default", "dontAsk", "plan"] as const;
    const { rerender } = render(<Chat transport={t.transport} mode="plan" allowedModes={host} onModeChange={onModeChange} />);
    await waitFor(() => expect(t.set).toEqual(["plan"]));
    fireEvent.click(await chip());
    fireEvent.click(screen.getAllByRole("menuitemradio").find((i) => i.textContent!.startsWith("Strict"))!);
    expect(onModeChange).toHaveBeenCalledWith("dontAsk");
    await act(async () => {});
    expect(t.set).toEqual(["plan"]);
    rerender(<Chat transport={t.transport} mode="dontAsk" allowedModes={host} onModeChange={onModeChange} />);
    await waitFor(() => expect(t.set).toEqual(["plan", "dontAsk"]));
  });

  it("asks igni once for a host mode it refuses, and says so", async () => {
    const t = modeTransport({ allowed: ["default", "plan"] });
    render(<Chat transport={t.transport} mode="dontAsk" />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Strict is not available here."));
    await act(async () => {});
    expect(t.set).toEqual([]);
  });

  it("asks igni once for a host mode igni then refuses, even as the host draws again", async () => {
    const t = modeTransport({ refuse: ["dontAsk"] });
    const { rerender } = render(<Chat transport={t.transport} mode="dontAsk" allowedModes={["default", "dontAsk"]} />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    // A host that passes a fresh array each time it draws starts nothing over.
    for (let i = 0; i < 3; i++) {
      rerender(<Chat transport={t.transport} mode="dontAsk" allowedModes={["default", "dontAsk"]} />);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    }
    expect(t.set).toEqual(["dontAsk"]);
  });

  it("is read again when it changes elsewhere: the transport's word, or igni's push", async () => {
    const t = modeTransport();
    render(<Chat transport={t.transport} />);
    await chip();
    act(() => t.elsewhere("bypassPermissions"));
    await waitFor(() => expect(screen.getByRole("button", { name: /Permission mode: Auto/ })).toBeTruthy());
    t.changeQuietly("dontAsk");
    act(() => t.emit({ type: "push_notification", channel: "permission_mode_changed", payload: { mode: "dontAsk" } }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Permission mode: Strict/ })).toBeTruthy());
  });
});

describe("the schedule form's approvals", () => {
  it("offer only the host's modes, never Auto, and a new task starts on the first", () => {
    render(<ScheduleForm onSave={() => {}} onCancel={() => {}} allowedModes={["dontAsk", "bypassPermissions"]} />);
    const select = screen.getByLabelText("Approvals") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["Strict"]);
    expect(select.value).toBe("dontAsk");
  });

  it("keep a task's mode the host no longer offers, shown as not offered", () => {
    render(
      <ScheduleForm
        onSave={() => {}}
        onCancel={() => {}}
        allowedModes={["dontAsk"]}
        task={{ id: "t", description: "x", status: "pending", recurrence: "every 1 days", permission_mode: "default" }}
      />,
    );
    const select = screen.getByLabelText("Approvals") as HTMLSelectElement;
    expect(select.value).toBe("default");
    expect([...select.options].map((o) => o.textContent)).toEqual(["Strict", "Ask (not offered)"]);
  });

  it("offer Ask and Strict without the prop", () => {
    render(<ScheduleForm onSave={() => {}} onCancel={() => {}} />);
    expect([...(screen.getByLabelText("Approvals") as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(["Ask", "Strict"]);
  });
});
