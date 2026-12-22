/**
 * How the schedules screen reaches igni: through the host's own backend,
 * which calls igni's scheduler RPCs (with `@ignite-ember/igni-client`).
 * Each method names the RPC it stands for. A program never sets Auto: that
 * mode is the person's, in igni's own window.
 */

/** How a task's runs treat approvals: `default` (Ask) or `dontAsk` (Strict); `bypassPermissions` (Auto) only appears on tasks the person set. */
export type TaskRunMode = "default" | "dontAsk" | "bypassPermissions";

/** Where a task stands. */
export type TaskStatus = "pending" | "running" | "completed" | "failed" | "cancelled";

/** A scheduled task (`get_scheduled_tasks`). */
export interface ScheduledTaskInfo {
  /** The task's id (8 hex characters). */
  id: string;
  /** The prompt it runs, or the name a workflow task is listed under. */
  description: string;
  /** When it is next due, as a wall-clock time in `time_zone`. */
  scheduled_at?: string;
  /** Where the task stands. */
  status: TaskStatus;
  /** `every N <unit>` or `cron <five fields>`; empty for a one-time task. */
  recurrence?: string;
  /** The workflow it starts instead of a prompt; empty for a prompt. */
  workflow?: string;
  /** The input the workflow is started with. */
  workflow_args?: Record<string, unknown>;
  /** How many times a failed run is tried again, 0–5. */
  retries?: number;
  /** How its runs treat approvals. */
  permission_mode?: TaskRunMode;
  /** The IANA zone its times are read in. */
  time_zone?: string;
  /** What the last run produced, once it completed. */
  result?: string;
  /** Why the last run failed. */
  error?: string;
  /** The id its occurrences share; its runs are listed under it. */
  series_id?: string;
  /** The only secrets its runs get; absent or null: every secret the VM holds. */
  secrets?: string[] | null;
}

/** Where one run of a task stands. */
export type ScheduledRunOutcome = "running" | "succeeded" | "failed" | "waiting" | "gave_up";

/** One run of a task (`get_scheduled_task_runs`). */
export interface ScheduledRunInfo {
  /** The run's id. */
  run_id: string;
  /** The session it ran in; open it to read the run. */
  session_id?: string;
  /** The run session's title. */
  title?: string;
  /** UTC instant. */
  fired_at: string;
  /** When it ended, as a UTC instant; absent while it runs. */
  ended_at?: string | null;
  /** Where the run stands. */
  outcome: ScheduledRunOutcome;
  /** Why it ended as it did, when igni says. */
  detail?: string;
  /** The secret names the run got; absent: every secret the VM holds. */
  secrets?: string[] | null;
}

/** What makes or changes a task (`create_scheduled_task`, `update_scheduled_task`). */
export interface ScheduledTaskSpec {
  /** The prompt the agent runs; for a workflow task, the name it is listed under. */
  description: string;
  /** `in 30 minutes`, `daily at 9am`, `every 2 hours`…; empty when `cron` is given. */
  when?: string;
  /** A five-field cron expression, read in `time_zone`; takes the place of `when`. */
  cron?: string;
  /** IANA zone; empty for the person's. */
  time_zone?: string;
  /** A workflow to start instead of a prompt; empty for none. */
  workflow?: string;
  /** The input the workflow is started with. */
  workflow_args?: Record<string, unknown>;
  /** How many times a failed run is tried again, 0–5. */
  retries?: number;
  /** Ask or Strict; never Auto. */
  permission_mode?: "default" | "dontAsk";
  /** The only secrets its runs get; null: every secret the VM holds; `[]`: none. */
  secrets?: string[] | null;
}

/** The schedules screen's way to igni, through the host's backend. */
export interface SchedulesTransport {
  /** Every task, done ones included (`get_scheduled_tasks` with `include_done`). */
  listTasks(): Promise<ScheduledTaskInfo[]>;
  /** A task's runs, newest first (`get_scheduled_task_runs`). */
  listRuns(taskId: string): Promise<ScheduledRunInfo[]>;
  /** Make a task (`create_scheduled_task`). Optional: left out, there is no New. */
  create?(spec: ScheduledTaskSpec): Promise<ScheduledTaskInfo>;
  /** Change a pending task in full (`update_scheduled_task`). Optional: left out, there is no Edit. */
  update?(taskId: string, spec: ScheduledTaskSpec): Promise<ScheduledTaskInfo>;
  /** Delete a task and its occurrences (`delete_scheduled_task`). Optional. */
  remove?(taskId: string): Promise<void>;
  /** Run the task's work now (`execute_scheduled_task`). Optional. */
  runNow?(task: ScheduledTaskInfo): Promise<void>;
  /** Cancel a pending or running task (`cancel_scheduled_task`). */
  cancel(taskId: string): Promise<void>;
  /** The names of the secrets the VM holds, never their values (`list_secret_names`). Optional: left out, there is no secrets choice. */
  listSecretNames?(): Promise<string[]>;
}
