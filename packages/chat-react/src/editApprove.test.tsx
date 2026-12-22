// @vitest-environment jsdom
// Editing a waiting call's arguments before allowing it once, and the
// secrets a scheduled task or a workflow run may use.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ApprovalDecision, JsonValue, Requirement } from "./events.js";
import { ApprovalCard } from "./items/ApprovalCard.js";
import { changedKeys, kindOf, parseDraft } from "./items/ApprovalEdit.js";
import type { ApprovalItem } from "./model.js";
import { EMPTY, answered, reduce } from "./reducer.js";
import { ScheduleForm } from "./schedules/ScheduleForm.js";
import { SecretsPicker, secretsModeOf } from "./screens/SecretsPicker.js";
import { foldApproval, markAnswered } from "./workflows/approvals.js";
import { StartWorkflowForm } from "./workflows/StartWorkflowForm.js";

afterEach(cleanup);

const req = (args: Record<string, JsonValue>, editable = true, id = "q1"): Requirement => ({
  requirement_id: id,
  tool_name: "write_file",
  friendly_name: "Write file",
  tool_args: args,
  editable,
});

const item = (over: Partial<ApprovalItem> = {}, requirements = [req({ path: "a.txt" })]): ApprovalItem => ({
  kind: "approval",
  id: 1,
  runId: "r1",
  requirements,
  state: "pending",
  resolved: [],
  ...over,
});

describe("the edit form's fields", () => {
  it("are typed by the value: text, long text, number, true/false, JSON", () => {
    expect(kindOf("short")).toBe("text");
    expect(kindOf("x".repeat(81))).toBe("long");
    expect(kindOf("a\nb")).toBe("long");
    expect(kindOf(3)).toBe("number");
    expect(kindOf(false)).toBe("boolean");
    expect(kindOf([1])).toBe("json");
    expect(kindOf({ a: 1 })).toBe("json");
    expect(kindOf(null)).toBe("json");
  });

  it("read back as values, or say why not", () => {
    expect(parseDraft("number", "4.5")).toEqual({ value: 4.5 });
    expect(parseDraft("number", "")).toEqual({ error: "Enter a number." });
    expect(parseDraft("number", "4x")).toEqual({ error: "Enter a number." });
    expect(parseDraft("boolean", "true")).toEqual({ value: true });
    expect(parseDraft("json", '{"a":1}')).toEqual({ value: { a: 1 } });
    expect(parseDraft("json", "{a")).toEqual({ error: "Enter valid JSON." });
    expect(parseDraft("text", " x ")).toEqual({ value: " x " });
  });

  it("name what changed", () => {
    expect(changedKeys({ a: 1, b: "x" }, { a: 2, b: "x" })).toEqual(["a"]);
    expect(changedKeys({ a: 1 }, { a: 1, c: true })).toEqual(["c"]);
    expect(changedKeys(null, null)).toEqual([]);
  });
});

describe("an approval card with an editable call", () => {
  it("offers Edit only while the call waits, is editable, and has arguments", () => {
    const { rerender } = render(<ApprovalCard item={item()} onDecide={() => {}} />);
    expect(screen.getByRole("button", { name: /Edit the arguments/ })).toBeTruthy();
    rerender(<ApprovalCard item={item({}, [req({ path: "a" }, false)])} onDecide={() => {}} />);
    expect(screen.queryByRole("button", { name: /Edit the arguments/ })).toBeNull();
    rerender(<ApprovalCard item={item({}, [req({})])} onDecide={() => {}} />);
    expect(screen.queryByRole("button", { name: /Edit the arguments/ })).toBeNull();
    rerender(<ApprovalCard item={item({ state: "answered" })} onDecide={() => {}} />);
    expect(screen.queryByRole("button", { name: /Edit the arguments/ })).toBeNull();
  });

  it("turns the arguments into typed fields and sends confirm, once and the changes", () => {
    const onDecide = vi.fn<(d: ApprovalDecision[]) => void>();
    const args = { path: "a.txt", lines: 3, force: false, tags: ["x"], body: "line one\nline two" };
    render(<ApprovalCard item={item({}, [req(args)])} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: /Edit the arguments/ }));
    const path = screen.getByLabelText("path") as HTMLInputElement;
    expect(document.activeElement).toBe(path);
    expect(path.tagName).toBe("INPUT");
    expect((screen.getByLabelText("lines") as HTMLInputElement).inputMode).toBe("decimal");
    expect((screen.getByLabelText("force") as HTMLInputElement).type).toBe("checkbox");
    expect(screen.getByLabelText("tags").tagName).toBe("TEXTAREA");
    expect(screen.getByLabelText("body").tagName).toBe("TEXTAREA");
    fireEvent.change(path, { target: { value: "b.txt" } });
    fireEvent.change(screen.getByLabelText("lines"), { target: { value: "7" } });
    fireEvent.click(screen.getByLabelText("force"));
    fireEvent.change(screen.getByLabelText("tags"), { target: { value: '["x","y"]' } });
    fireEvent.click(screen.getByRole("button", { name: "Allow with changes" }));
    expect(onDecide).toHaveBeenCalledWith([
      {
        requirement_id: "q1",
        action: "confirm",
        choice: "once",
        edited_args: { path: "b.txt", lines: 7, force: true, tags: ["x", "y"], body: "line one\nline two" },
      },
    ]);
  });

  it("sends a plain allow once when nothing changed", () => {
    const onDecide = vi.fn();
    render(<ApprovalCard item={item()} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: /Edit the arguments/ }));
    fireEvent.click(screen.getByRole("button", { name: "Allow with changes" }));
    expect(onDecide).toHaveBeenCalledWith([{ requirement_id: "q1", action: "confirm", choice: "once" }]);
  });

  it("refuses a field that is not its type, and sends nothing", () => {
    const onDecide = vi.fn();
    render(<ApprovalCard item={item({}, [req({ n: 1, meta: { a: 1 } })])} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: /Edit the arguments/ }));
    fireEvent.change(screen.getByLabelText("n"), { target: { value: "lots" } });
    fireEvent.change(screen.getByLabelText("meta"), { target: { value: "{broken" } });
    fireEvent.click(screen.getByRole("button", { name: "Allow with changes" }));
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.getByText("Enter a number.")).toBeTruthy();
    expect(screen.getByText("Enter valid JSON.")).toBeTruthy();
    expect(screen.getByLabelText("n").getAttribute("aria-invalid")).toBe("true");
  });

  it("goes back to the arguments on Cancel or Escape, with focus on Edit, and Escape goes no further", () => {
    const outer = vi.fn();
    render(
      <div onKeyDown={outer}>
        <ApprovalCard item={item()} onDecide={() => {}} />
      </div>,
    );
    const edit = () => screen.getByRole("button", { name: /Edit the arguments/ });
    fireEvent.click(edit());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Change the arguments" })).toBeNull();
    expect(document.activeElement).toBe(edit());
    fireEvent.click(edit());
    fireEvent.keyDown(screen.getByLabelText("path"), { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Change the arguments" })).toBeNull();
    expect(outer).not.toHaveBeenCalled();
  });

  it("says igni's refusal and waits again, from the first call", () => {
    const two = [req({ path: "a" }, true, "q1"), req({ path: "b" }, true, "q2")];
    const onDecide = vi.fn();
    const { rerender } = render(<ApprovalCard item={item({}, two)} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: "Allow once" }));
    expect(screen.getByText("2/2")).toBeTruthy();
    rerender(<ApprovalCard item={item({ refusal: "q2: the path is protected" }, two)} onDecide={onDecide} />);
    expect(screen.getByRole("alert").textContent).toContain("q2: the path is protected");
    expect(screen.getByText("1/2")).toBeTruthy();
  });

  it("shows Approved with changes, and what changed", () => {
    const changes = { q1: { before: { path: "a.txt", n: 1 }, after: { path: "b.txt", n: 1 } } };
    render(<ApprovalCard item={item({ state: "answered", changes })} onDecide={() => {}} />);
    expect(screen.getByText("Approved with changes")).toBeTruthy();
    // The arguments shown are the ones the call ran with.
    const rows = document.querySelector(".hitl-args")!.textContent!;
    expect(rows).toContain("b.txt");
    expect(rows).not.toContain("a.txt");
    const summary = screen.getByText("What changed");
    const details = summary.closest("details")!;
    expect(details.textContent).toContain("path");
    expect(details.textContent).toContain('"a.txt"');
    expect(details.textContent).toContain('"b.txt"');
    expect(details.textContent).not.toContain("n1");
  });
});

describe("the chat's approvals with changed arguments", () => {
  const paused = reduce(EMPTY, { type: "run_paused", run_id: "r1", requirements: [req({ path: "a" })] });
  const cardId = paused.items[0]!.id;
  const edited: ApprovalDecision[] = [{ requirement_id: "q1", action: "confirm", choice: "once", edited_args: { path: "b" } }];

  it("wait for igni's word after changes are sent", () => {
    const sent = answered(paused, cardId, edited);
    expect(sent.items[0]).toMatchObject({ state: "answered", editsSent: ["q1"] });
    expect(answered(paused, cardId, [{ requirement_id: "q1", action: "confirm", choice: "once" }]).items[0]).toMatchObject({
      editsSent: [],
    });
  });

  it("wait again on edit_refused, said on the card and not as an error row", () => {
    const refused = reduce(answered(paused, cardId, edited), { type: "error", code: "edit_refused", text: "q1: no" });
    expect(refused.items).toHaveLength(1);
    expect(refused.items[0]).toMatchObject({ state: "pending", refusal: "q1: no", editsSent: [] });
    // Answered again, the refusal goes.
    expect(answered(refused, cardId, []).items[0]).not.toHaveProperty("refusal");
  });

  it("say an edit_refused with no card that sent changes as an error row", () => {
    const state = reduce(paused, { type: "error", code: "edit_refused", text: "q1: no" });
    expect(state.items.at(-1)).toMatchObject({ kind: "error", text: "q1: no" });
  });

  it("keep what an edited call ran with", () => {
    const done = reduce(answered(paused, cardId, edited), {
      type: "requirement_resolved",
      requirement_id: "q1",
      edited: true,
      original_args: { path: "a" },
      edited_args: { path: "b" },
    });
    expect(done.items[0]).toMatchObject({ state: "answered", editsSent: [], changes: { q1: { before: { path: "a" }, after: { path: "b" } } } });
  });
});

describe("a workflow's approvals with changed arguments", () => {
  const items = foldApproval([], { type: "run_paused", run_id: "r1", requirements: [req({ path: "a" })] });
  const edited: ApprovalDecision[] = [{ requirement_id: "q1", action: "confirm", choice: "once", edited_args: { path: "b" } }];

  it("wait again on edit_refused", () => {
    const refused = foldApproval(markAnswered(items, 1, edited), { type: "error", code: "edit_refused", text: "no" });
    expect(refused[0]).toMatchObject({ state: "pending", refusal: "no", editsSent: [] });
    expect(foldApproval(markAnswered(items, 1), { type: "error", code: "edit_refused", text: "no" })[0]).toMatchObject({ state: "answered" });
    const sent = markAnswered(items, 1, edited);
    expect(foldApproval(sent, { type: "error", code: "other", text: "no" })).toEqual(sent);
  });

  it("keep what an edited call ran with, after it was answered here", () => {
    const done = foldApproval(markAnswered(items, 1, edited), {
      type: "requirement_resolved",
      requirement_id: "q1",
      edited: true,
      original_args: { path: "a" },
      edited_args: { path: "b" },
    });
    expect(done[0]).toMatchObject({ state: "answered", changes: { q1: { before: { path: "a" }, after: { path: "b" } } } });
  });
});

describe("the secrets a run may use", () => {
  it("are all of the VM's by default, chosen ones, or none", () => {
    expect(secretsModeOf(null)).toBe("all");
    expect(secretsModeOf(["A"])).toBe("some");
    expect(secretsModeOf([])).toBe("none");
  });

  it("are chosen from the VM's names, values never shown", () => {
    const onChange = vi.fn();
    const { rerender } = render(<SecretsPicker names={["B_KEY", "A_KEY"]} value={null} onChange={onChange} />);
    expect((screen.getByLabelText("All the VM's secrets") as HTMLInputElement).checked).toBe(true);
    // Only these starts with nothing ticked: no secret is granted until the person picks one.
    fireEvent.click(screen.getByLabelText("Only these"));
    expect(onChange).toHaveBeenLastCalledWith([]);
    rerender(<SecretsPicker names={["B_KEY", "A_KEY"]} value={[]} onChange={onChange} />);
    expect((screen.getByLabelText("Only these") as HTMLInputElement).checked).toBe(true);
    expect((screen.getAllByRole("checkbox") as HTMLInputElement[]).every((b) => !b.checked)).toBe(true);
    fireEvent.click(screen.getByLabelText("None"));
    expect(onChange).toHaveBeenLastCalledWith([]);
    rerender(<SecretsPicker names={["B_KEY", "A_KEY"]} value={[]} onChange={onChange} />);
    expect((screen.getByLabelText("None") as HTMLInputElement).checked).toBe(true);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    rerender(<SecretsPicker names={["B_KEY", "A_KEY"]} value={["A_KEY", "GONE"]} onChange={onChange} />);
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.map((b) => b.closest("label")!.textContent!.trim())).toEqual(["A_KEY", "B_KEY", "GONE(not on this VM)"]);
    fireEvent.click(boxes[1]!);
    expect(onChange).toHaveBeenLastCalledWith(["A_KEY", "B_KEY", "GONE"]);
    fireEvent.click(boxes[0]!);
    expect(onChange).toHaveBeenLastCalledWith(["GONE"]);
  });

  it("say so when the VM holds none, and Only these is not offered", () => {
    render(<SecretsPicker names={[]} value={null} onChange={() => {}} />);
    expect(screen.getByText("This VM holds no secrets.")).toBeTruthy();
    expect((screen.getByLabelText("Only these") as HTMLInputElement).disabled).toBe(true);
  });

  it("go with a scheduled task only when the form offers the choice", async () => {
    const onSave = vi.fn();
    render(<ScheduleForm onSave={onSave} onCancel={() => {}} />);
    expect(screen.queryByText("Secrets this run may use")).toBeNull();
    fireEvent.change(screen.getByLabelText(/What to do/), { target: { value: "Summarise" } });
    fireEvent.change(screen.getByLabelText("When it runs"), { target: { value: "daily at 9am" } });
    fireEvent.submit(screen.getByRole("button", { name: "Schedule" }).closest("form")!);
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).not.toHaveProperty("secrets");

    onSave.mockClear();
    cleanup();
    render(
      <ScheduleForm
        onSave={onSave}
        onCancel={() => {}}
        secretNames={["API_KEY", "DB_URL"]}
        task={{ id: "t1", description: "Summarise", status: "pending", recurrence: "every 1 days", secrets: ["DB_URL"] }}
      />,
    );
    expect((screen.getByLabelText("Only these") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByLabelText("API_KEY"));
    fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0].secrets).toEqual(["API_KEY", "DB_URL"]);
  });

  it("start a workflow with the workflow's default, changed or not", async () => {
    const onStart = vi.fn();
    render(
      <StartWorkflowForm
        workflow={{ name: "vendor-review", secrets: ["ISORA_TOKEN"] }}
        onStart={onStart}
        secretNames={["ISORA_TOKEN", "OTHER"]}
      />,
    );
    expect((screen.getByLabelText("ISORA_TOKEN") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByLabelText("None"));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(onStart).toHaveBeenCalledWith({}, []));
  });

  it("are left out of a workflow start without the choice", async () => {
    const onStart = vi.fn();
    render(<StartWorkflowForm workflow={{ name: "vendor-review" }} onStart={onStart} />);
    expect(screen.queryByText("Secrets this run may use")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(onStart).toHaveBeenCalledWith({}));
  });
});

describe("the styles", () => {
  const chat = readFileSync(resolve(__dirname, "../chat.css"), "utf-8");
  it("draw the edit form's controls through the tokens, not the browser's look", () => {
    expect(chat).toMatch(/\.igni-chat \.approval-edit-input \{[^}]*background: var\(--bg-inset\)/);
    expect(chat).toMatch(/\.igni-chat \.approval-edit-check input\[type="checkbox"\] \{[^}]*appearance: none/);
    expect(chat).toMatch(/\.igni-chat \.approval-edit-input:focus \{[^}]*var\(--accent\)/);
  });
});
