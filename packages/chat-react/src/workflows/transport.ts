/**
 * How the workflows screen reaches igni: through the host's own backend,
 * which calls igni's workflow RPCs (with `@ignite-ember/igni-client`) and
 * relays the `workflow_event` pushes to the page. Each method names the RPC
 * it stands for.
 */

import type { ApprovalDecision, ErrorMessage, RequirementDetails, RequirementResolved, RunPaused } from "../events.js";
import type { Unsubscribe } from "../transport.js";

/** One step a workflow declares (`list_workflows`). */
export interface WorkflowStep {
  /** The step's short name. */
  title?: string;
  /** What it does, when the workflow says. */
  detail?: string;
}

/** A workflow the session can run (`list_workflows`). */
export interface WorkflowInfo {
  /** The name to run it by. */
  name: string;
  /** What it does; may be empty. */
  description?: string;
  /** When it is the right one to run (the wire's `whenToUse`). */
  whenToUse?: string;
  /** Its steps, in order. */
  phases?: WorkflowStep[];
  /** The file it was read from. */
  path?: string;
  /** The secrets its runs get by default (the workflow's `meta.secrets`); absent: every secret the VM holds. */
  secrets?: string[] | null;
}

/** Where a run stands. */
export type WorkflowRunStatus = "running" | "cancelling" | "completed" | "failed" | "cancelled" | "interrupted";

/** A run in brief (`list_workflow_runs`). */
export interface WorkflowRunSummary {
  /** Id of the run. */
  workflow_run_id: string;
  /** Name of the workflow. */
  name: string;
  /** Where the run stands. */
  state: WorkflowRunStatus;
  /** Epoch milliseconds. */
  started_at: number;
  /** When it ended, in epoch ms; absent while it runs. */
  ended_at?: number | null;
  /** The phase it is in while it runs. */
  current_phase?: string | null;
  /** `run_seq` of the run's latest event: fold in only pushes after it. */
  last_seq: number;
  /** The run this one retries, when it is a retry. */
  retry_of?: string;
}

/** A phase as a run reports it (`get_workflow_run`). */
export interface WorkflowPhaseReport {
  /** The phase's id within the run. */
  phase_id: string;
  /** The phase's title, as the workflow named it. */
  title: string;
  /** Where the phase stands. */
  state: "running" | "completed" | "failed" | "cancelled";
  /** When it started, in epoch ms. */
  started_at: number;
  /** When it ended, in epoch ms; absent while it runs. */
  ended_at?: number | null;
}

/** One `agent()` call as a run reports it (`get_workflow_run`). */
export interface WorkflowAgentReport {
  /** The call's id within the run. */
  id: string;
  /** The workflow's own name for the call. */
  label: string;
  /** The phase it was made in; absent outside one. */
  phase_id?: string | null;
  /** Where the call stands. */
  state: "running" | "completed" | "failed" | "timeout";
  /** When it started, in epoch ms. */
  started_at: number;
  /** When it ended, in epoch ms; absent while it runs. */
  ended_at?: number | null;
  /** Why a failed or timed-out call failed. */
  error?: string;
}

/** A line a run logged. */
export interface WorkflowLogReport {
  /** When it was written, in epoch ms. */
  ts: number;
  /** The line. */
  text: string;
  /** The phase it was written in. */
  phase_id?: string | null;
}

/** A run as far as it has gone (`get_workflow_run`). */
export interface WorkflowRunDetail extends WorkflowRunSummary {
  /** The input it was started with. */
  args?: Record<string, unknown>;
  /** The phases it entered, in order. */
  phases: WorkflowPhaseReport[];
  /** Every `agent()` call it made, in order. */
  agent_calls: WorkflowAgentReport[];
  /** The lines it logged, in order. */
  logs?: WorkflowLogReport[];
  /** What it returned, once it completed. */
  result?: unknown;
  /** Why it failed, once it failed. */
  error?: string;
  /** The secret names the run got; absent: every secret the VM holds. */
  secrets?: string[] | null;
}

/** A run that was started (`run_workflow`, `retry_workflow_run`). */
export interface WorkflowStarted {
  /** Id of the new run; its pushes carry it. */
  workflow_run_id: string;
  /** Name of the workflow started. */
  name: string;
}

/** One `workflow_event` push, as igni sends it. */
export interface WorkflowEventRecord {
  /** The run the push belongs to. */
  workflow_run_id: string;
  /** Name of the workflow. */
  name: string;
  /** Epoch milliseconds. */
  ts: number;
  /** The run's own event number: later pushes carry higher ones. */
  run_seq?: number;
  /** The runtime's own counter, kept for diagnostics. */
  seq?: number;
  /** What happened: `phase_started`, `agent_completed`, `log`, `workflow_completed`… */
  type: string;
  /** The event's fields, as the workflow runtime wrote them. */
  payload?: unknown;
}

/** What a workflow's approval questions arrive as: the chat's own pauses, and igni's `edit_refused` error. */
export type WorkflowApprovalEvent = RunPaused | RequirementResolved | RequirementDetails | ErrorMessage;

/** The workflows screen's way to igni, through the host's backend. */
export interface WorkflowsTransport {
  /** The workflows the session can run (`list_workflows`). */
  listWorkflows(): Promise<WorkflowInfo[]>;
  /** The session's runs, newest first (`list_workflow_runs`). */
  listRuns(): Promise<WorkflowRunSummary[]>;
  /** One run as far as it has gone (`get_workflow_run`). */
  getRun(workflowRunId: string): Promise<WorkflowRunDetail>;
  /** Start a workflow with its input (`run_workflow`). `secrets` names the only secrets the run gets;
   *  left out, the workflow's own default, else every secret the VM holds; `[]`, none. */
  run(name: string, args: Record<string, unknown>, options?: { secrets?: string[] | null }): Promise<WorkflowStarted>;
  /** Stop a running run; `true` when a live run was stopped (`cancel_workflow`). */
  cancel(workflowRunId: string): Promise<boolean>;
  /** The names of the secrets the VM holds, never their values (`list_secret_names`). Optional: left out, there is no secrets choice. */
  listSecretNames?(): Promise<string[]>;
  /** Run an ended run again from the top (`retry_workflow_run`), with the same input and secrets. Optional: left out, there is no Retry. */
  retry?(workflowRunId: string): Promise<WorkflowStarted>;
  /** Every `workflow_event` push of the session, as it arrives. */
  subscribe(onEvent: (event: WorkflowEventRecord) => void): Unsubscribe;
  /** The session's approval questions (`run_paused`, `requirement_resolved`, `requirement_details`). Optional. */
  subscribeApprovals?(onEvent: (event: WorkflowApprovalEvent) => void): Unsubscribe;
  /** Answer a paused call's questions (`hitl_response`). Optional: without it (or `subscribeApprovals`) the screen shows no questions. */
  approve?(runId: string, decisions: ApprovalDecision[]): Promise<void>;
}
