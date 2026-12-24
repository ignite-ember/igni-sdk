// @vitest-environment jsdom
/**
 * The schedules screen: filters and search, a task with its runs, making and
 * changing a task (never Auto), delete with a second step, run now, cancel,
 * and the compact layout.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { draftOf, specOf, type ScheduleDraft } from "./ScheduleForm.js";
import { Schedules, visibleTasks } from "./Schedules.js";
import type { ScheduledTaskInfo, SchedulesTransport } from "./transport.js";

afterEach(cleanup);

const TASKS: ScheduledTaskInfo[] = [
  {
    id: "t1",
    description: "Summarise the inbox",
    status: "pending",
    scheduled_at: "2026-12-23T09:00:00",
    recurrence: "every 1 days",
    retries: 2,
    permission_mode: "dontAsk",
    time_zone: "Europe/Amsterdam",
  },
  { id: "t2", description: "Weekly review", status: "completed", workflow: "review", result: "**done**", scheduled_at: "2026-12-20T09:00:00" },
  { id: "t3", description: "Broken", status: "failed", error: "it broke", recurrence: "cron 0 9 * * 1-5", permission_mode: "bypassPermissions" },
  { id: "t4", description: "Old", status: "cancelled" },
];

function fake(overrides: Partial<SchedulesTransport> = {}): SchedulesTransport {
  return {
    listTasks: vi.fn(async () => TASKS),
    listRuns: vi.fn(async () => [
      { run_id: "u1", fired_at: "2026-12-22T09:00:00Z", outcome: "succeeded" as const, detail: "ok" },
      { run_id: "u2", fired_at: "2026-12-21T09:00:00Z", outcome: "gave_up" as const },
    ]),
    create: vi.fn(async (spec) => ({ id: "t9", status: "pending" as const, description: spec.description })),
    update: vi.fn(async (id, spec) => ({ id, status: "pending" as const, description: spec.description })),
    remove: vi.fn(async () => undefined),
    runNow: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    ...overrides,
  };
}

const BASE: ScheduleDraft = {
  kind: "prompt",
  description: "do it",
  workflow: "",
  args: "{}",
  timing: "when",
  when: "daily at 9am",
  cron: "",
  timeZone: "UTC",
  retries: "1",
  mode: "default",
};

describe("the task spec", () => {
  it("is a prompt with words for when, or a workflow on a cron", () => {
    expect(specOf(BASE)).toEqual({
      spec: { description: "do it", when: "daily at 9am", time_zone: "UTC", retries: 1, permission_mode: "default" },
    });
    expect(
      specOf({ ...BASE, kind: "workflow", workflow: "review", args: '{"a":1}', timing: "cron", cron: " 0  9 * * 1-5 ", mode: "dontAsk" }),
    ).toEqual({
      spec: {
        description: "do it",
        cron: "0 9 * * 1-5",
        workflow: "review",
        workflow_args: { a: 1 },
        time_zone: "UTC",
        retries: 1,
        permission_mode: "dontAsk",
      },
    });
  });

  it("says what is missing or wrong", () => {
    const error = (d: Partial<ScheduleDraft>) => {
      const r = specOf({ ...BASE, ...d });
      return "error" in r ? r.error : "";
    };
    expect(error({ description: " " })).toMatch(/Say what/);
    expect(error({ kind: "workflow", description: "" })).toMatch(/name/);
    expect(error({ retries: "6" })).toMatch(/0 to 5/);
    expect(error({ retries: "1.5" })).toMatch(/0 to 5/);
    expect(error({ when: "" })).toMatch(/Say when/);
    expect(error({ timing: "cron", cron: "0 9 * *" })).toMatch(/five fields/);
    expect(error({ kind: "workflow", workflow: "" })).toMatch(/Pick the workflow/);
    expect(error({ kind: "workflow", workflow: "w", args: "[" })).toMatch(/not valid JSON/);
  });

  it("drafts from a task: a cron recurrence becomes cron, and Auto is not carried", () => {
    expect(draftOf(TASKS[2])).toMatchObject({ timing: "cron", cron: "0 9 * * 1-5", mode: "default" });
    expect(draftOf(TASKS[0])).toMatchObject({ timing: "when", when: "every 1 days", mode: "dontAsk", retries: "2" });
    expect(draftOf(TASKS[1])).toMatchObject({ kind: "workflow", workflow: "review" });
    expect(draftOf()).toMatchObject({ kind: "prompt", description: "", retries: "0" });
  });
});

describe("the list", () => {
  it("filters, searches and puts active tasks first", () => {
    expect(visibleTasks(TASKS, "active", "").map((t) => t.id)).toEqual(["t1"]);
    expect(visibleTasks(TASKS, "all", "").map((t) => t.id)[0]).toBe("t1");
    expect(visibleTasks(TASKS, "failed", "").map((t) => t.id)).toEqual(["t3"]);
    expect(visibleTasks(TASKS, "all", "WEEKLY").map((t) => t.id)).toEqual(["t2"]);
    expect(visibleTasks(TASKS, "all", "t4").map((t) => t.id)).toEqual(["t4"]);
    const order = visibleTasks(
      [
        { id: "late", description: "a", status: "completed", scheduled_at: "2027-01-01T00:00:00" },
        { id: "soon", description: "b", status: "pending", scheduled_at: "2026-01-01T00:00:00" },
        { id: "mid", description: "c", status: "failed", scheduled_at: "2026-06-01T00:00:00" },
      ],
      "all",
      "",
    );
    expect(order.map((t) => t.id)).toEqual(["soon", "late", "mid"]);
  });
});

describe("<Schedules>", () => {
  it("shows a task's facts and runs, and runs it now or cancels it", async () => {
    const transport = fake();
    render(<Schedules transport={transport} layout="full" refreshEveryMs={0} />);
    fireEvent.click(await screen.findByRole("button", { name: /Summarise the inbox/ }));
    const task = await screen.findByRole("article", { name: "Task Summarise the inbox" });
    expect(within(task).getByText("Strict")).toBeTruthy();
    expect(within(task).getByText("Europe/Amsterdam")).toBeTruthy();
    expect(within(task).getByText("every day")).toBeTruthy();
    expect(await within(task).findByText("ok")).toBeTruthy();
    expect(within(task).getByText("gave up")).toBeTruthy();
    fireEvent.click(within(task).getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(transport.runNow).toHaveBeenCalledWith(TASKS[0]));
    fireEvent.click(within(task).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(transport.cancel).toHaveBeenCalledWith("t1"));
  });

  it("deletes only after the second step, and Keep backs out", async () => {
    const transport = fake();
    render(<Schedules transport={transport} layout="full" refreshEveryMs={0} />);
    fireEvent.click(await screen.findByRole("button", { name: /Summarise the inbox/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete…" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(transport.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(transport.remove).toHaveBeenCalledWith("t1"));
    expect(await screen.findByText("Pick a task to see its runs.")).toBeTruthy();
  });

  it("makes a task, and offers Ask and Strict but never Auto", async () => {
    const transport = fake();
    render(<Schedules transport={transport} layout="full" refreshEveryMs={0} workflows={["review"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "New" }));
    const form = screen.getByRole("form", { name: "New scheduled task" });
    const modes = within(form).getByRole("combobox", { name: "Approvals" });
    expect(Array.from((modes as HTMLSelectElement).options).map((o) => o.text)).toEqual(["Ask", "Strict"]);
    fireEvent.click(within(form).getByRole("button", { name: "Schedule" }));
    expect((await within(form).findByRole("alert")).textContent).toMatch(/Say what/);
    fireEvent.change(within(form).getByLabelText("What to do"), { target: { value: "Tidy up" } });
    fireEvent.change(within(form).getByLabelText("When it runs"), { target: { value: "every 2 hours" } });
    fireEvent.change(modes, { target: { value: "dontAsk" } });
    fireEvent.click(within(form).getByRole("button", { name: "Schedule" }));
    await waitFor(() =>
      expect(transport.create).toHaveBeenCalledWith(expect.objectContaining({ description: "Tidy up", when: "every 2 hours", permission_mode: "dontAsk" })),
    );
  });

  it("picks the time zone from the list, starting at the browser's", async () => {
    const transport = fake();
    render(<Schedules transport={transport} layout="compact" refreshEveryMs={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "New" }));
    const form = screen.getByRole("form", { name: "New scheduled task" });
    const zone = within(form).getByRole("combobox", { name: "Time zone" }) as HTMLInputElement;
    expect(zone.value.startsWith(Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, " "))).toBe(true);
    fireEvent.focus(zone);
    fireEvent.change(zone, { target: { value: "kolkata" } });
    fireEvent.keyDown(zone, { key: "Enter" });
    fireEvent.change(within(form).getByLabelText("What to do"), { target: { value: "Tidy up" } });
    fireEvent.change(within(form).getByLabelText("When it runs"), { target: { value: "daily at 9am" } });
    fireEvent.click(within(form).getByRole("button", { name: "Schedule" }));
    await waitFor(() => expect(transport.create).toHaveBeenCalledWith(expect.objectContaining({ time_zone: "Asia/Kolkata" })));
  });

  it("makes a workflow task on a cron from the workflows it is given", async () => {
    const transport = fake();
    render(<Schedules transport={transport} layout="full" refreshEveryMs={0} workflows={["review"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "New" }));
    const form = screen.getByRole("form", { name: "New scheduled task" });
    fireEvent.click(within(form).getByLabelText("A workflow"));
    fireEvent.change(within(form).getByLabelText("Name it is listed under"), { target: { value: "Nightly" } });
    fireEvent.change(within(form).getByLabelText("Workflow"), { target: { value: "review" } });
    fireEvent.click(within(form).getByLabelText("Cron"));
    fireEvent.change(within(form).getByLabelText("Cron expression"), { target: { value: "0 2 * * *" } });
    fireEvent.click(within(form).getByRole("button", { name: "Schedule" }));
    await waitFor(() =>
      expect(transport.create).toHaveBeenCalledWith(expect.objectContaining({ workflow: "review", cron: "0 2 * * *", workflow_args: {} })),
    );
  });

  it("changes a pending task in place, and shows why a save was refused", async () => {
    const transport = fake({ update: vi.fn(async () => Promise.reject(new Error("not pending"))) });
    render(<Schedules transport={transport} layout="full" refreshEveryMs={0} />);
    fireEvent.click(await screen.findByRole("button", { name: /Summarise the inbox/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: "Change the task" });
    expect((within(form).getByLabelText("When it runs") as HTMLInputElement).value).toBe("every 1 days");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect((await within(form).findByRole("alert")).textContent).toBe("not pending");
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("article", { name: "Task Summarise the inbox" })).toBeTruthy();
  });

  it("puts the filters as tabs in the header, and leaves a task the new tab hides", async () => {
    render(<Schedules transport={fake()} layout="full" refreshEveryMs={0} />);
    const head = screen.getByRole("banner");
    const tabs = within(head).getByRole("tablist", { name: "Show" });
    fireEvent.click(await screen.findByRole("button", { name: /Summarise the inbox/ }));
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Active1", "All4", "Done1", "Failed1", "Cancelled1"]);
    expect(within(head).getByRole("button", { name: "New" })).toBeTruthy();
    await screen.findByRole("article", { name: "Task Summarise the inbox" });
    fireEvent.click(within(tabs).getByRole("tab", { name: /^All/ }));
    expect(screen.getByRole("article", { name: "Task Summarise the inbox" })).toBeTruthy();
    fireEvent.click(within(tabs).getByRole("tab", { name: /^Done/ }));
    expect(screen.queryByRole("article", { name: "Task Summarise the inbox" })).toBeNull();
    expect(screen.getByRole("button", { name: /Weekly review/ })).toBeTruthy();
  });

  it("offers Edit only for a task still to run", async () => {
    render(<Schedules transport={fake()} layout="full" refreshEveryMs={0} />);
    fireEvent.click(await screen.findByRole("tab", { name: /^All/ }));
    fireEvent.click(screen.getByRole("button", { name: /Weekly review/ }));
    await screen.findByRole("article", { name: "Task Weekly review" });
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("offers only what the transport can do", async () => {
    const transport = fake({ create: undefined, update: undefined, remove: undefined, runNow: undefined });
    render(<Schedules transport={transport} layout="full" refreshEveryMs={0} />);
    fireEvent.click(await screen.findByRole("button", { name: /Summarise the inbox/ }));
    await screen.findByRole("article", { name: "Task Summarise the inbox" });
    for (const name of ["New", "Edit", "Delete…", "Run now"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("filters the list, searches it, and says when nothing matches", async () => {
    render(<Schedules transport={fake()} layout="full" refreshEveryMs={0} />);
    await screen.findByRole("button", { name: /Summarise the inbox/ });
    expect(screen.queryByRole("button", { name: /Weekly review/ })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /^Done/ }));
    expect(screen.getByRole("button", { name: /Weekly review \(workflow\)/ }).closest("li")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search tasks"), { target: { value: "zzz" } });
    expect(screen.getByText("No tasks match.")).toBeTruthy();
  });

  it("shows a failed task's error, a done task's result, and re-reads the list on a timer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const transport = fake();
      render(<Schedules transport={transport} layout="full" refreshEveryMs={1000} />);
      fireEvent.click(await screen.findByRole("tab", { name: /^All/ }));
      fireEvent.click(screen.getByRole("button", { name: /Broken/ }));
      expect((await screen.findByRole("alert")).textContent).toBe("it broke");
      expect(screen.getByText("Auto")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Weekly review/ }));
      expect((await screen.findByRole("region", { name: "Result" })).textContent).toContain("done");
      await vi.advanceTimersByTimeAsync(2100);
      expect((transport.listTasks as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThanOrEqual(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is one thing at a time when compact, and says when reading fails", async () => {
    render(<Schedules transport={fake({ listRuns: vi.fn(async () => Promise.reject(new Error("gone"))) })} layout="compact" refreshEveryMs={0} />);
    fireEvent.click(await screen.findByRole("button", { name: /Summarise the inbox/ }));
    expect(screen.queryByLabelText("Search tasks")).toBeNull();
    expect((await screen.findByRole("alert")).textContent).toBe("gone");
    fireEvent.click(screen.getByRole("button", { name: "Back to Scheduled tasks" }));
    expect(screen.getByLabelText("Search tasks")).toBeTruthy();
  });

  it("names what is open in its header when compact, with one way back at each step", async () => {
    render(<Schedules transport={fake()} layout="compact" refreshEveryMs={0} />);
    const head = screen.getByRole("banner");
    fireEvent.click(await screen.findByRole("button", { name: /Summarise the inbox/ }));
    expect(within(head).getByRole("heading").textContent).toBe("Summarise the inbox");
    expect(within(head).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Back to Scheduled tasks"]);
    expect(within(head).queryByRole("tablist")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(within(head).getByRole("heading").textContent).toBe("Edit task");
    expect(within(head).getByText("Summarise the inbox")).toBeTruthy();
    fireEvent.click(within(head).getByRole("button", { name: "Back to the task" }));
    expect(screen.getByRole("article", { name: "Task Summarise the inbox" })).toBeTruthy();
    fireEvent.click(within(head).getByRole("button", { name: "Back to Scheduled tasks" }));
    fireEvent.click(within(head).getByRole("button", { name: "New" }));
    expect(within(head).getByRole("heading").textContent).toBe("New task");
    expect(within(head).queryByRole("button", { name: "New" })).toBeNull();
  });

  it("slides a detail in from the right and the list back from the left, when compact", async () => {
    const { container } = render(<Schedules transport={fake()} layout="compact" refreshEveryMs={0} />);
    fireEvent.click(await screen.findByRole("button", { name: /Summarise the inbox/ }));
    expect(container.querySelector(".igni-screen-detail")?.getAttribute("data-enter")).toBe("forward");
    fireEvent.click(screen.getByRole("button", { name: "Back to Scheduled tasks" }));
    expect(container.querySelector(".igni-screen-lists")?.getAttribute("data-enter")).toBe("back");
  });

  it("says when there is nothing scheduled", async () => {
    render(<Schedules transport={fake({ listTasks: vi.fn(async () => []) })} refreshEveryMs={0} />);
    expect(await screen.findByText("Nothing scheduled.")).toBeTruthy();
    // Nothing to filter or search through.
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
});

describe("an open task's runs", () => {
  const RUN = { run_id: "u1", fired_at: "2026-12-22T09:00:00Z", outcome: "succeeded" as const, detail: "the first" };
  const NEXT = { run_id: "u2", fired_at: "2026-12-23T09:00:00Z", outcome: "succeeded" as const, detail: "the second" };
  const openTask = async (name: RegExp) => fireEvent.click(await screen.findByRole("button", { name }));

  it("show a run that finished while the task is open", async () => {
    let runs: (typeof RUN)[] = [];
    render(<Schedules transport={fake({ listRuns: async () => runs })} refreshEveryMs={10} />);
    await openTask(/Summarise the inbox/);
    await screen.findByText("No runs yet.");
    runs = [RUN];
    await screen.findByText("the first");
  });

  it("show the run Run now started, without waiting for the timer", async () => {
    let runs = [RUN];
    const runNow = vi.fn(async () => void (runs = [NEXT, RUN]));
    render(<Schedules transport={fake({ listRuns: async () => runs, runNow })} refreshEveryMs={0} />);
    await openTask(/Summarise the inbox/);
    await screen.findByText("the first");
    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    await screen.findByText("the second");
  });

  it("are not asked for once the task is deleted", async () => {
    const asked: string[] = [];
    let deleted = false;
    const listRuns = async () => {
      if (deleted) asked.push("after");
      return [RUN];
    };
    const listTasks = vi.fn(async () => TASKS);
    render(<Schedules transport={fake({ listTasks, listRuns, remove: async () => void (deleted = true) })} refreshEveryMs={0} />);
    await openTask(/Summarise the inbox/);
    await screen.findByText("the first");
    fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(listTasks).toHaveBeenCalledTimes(2));
    expect(asked).toEqual([]);
  });
});
