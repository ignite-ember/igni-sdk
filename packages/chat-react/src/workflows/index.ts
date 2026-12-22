"use client";
// @ignite-ember/chat-react/workflows: igni's workflows screen for a host's
// own app — start a workflow, follow a run live, cancel or retry it, answer
// what it asks — over a transport the host's backend implements.

export { Workflows, type WorkflowsProps } from "./Workflows.js";
export { WorkflowRunView, type WorkflowRunViewProps } from "./WorkflowRunView.js";
export { StartWorkflowForm, readArgs, type StartWorkflowFormProps } from "./StartWorkflowForm.js";
export {
  applyEvent,
  fromDetail,
  isEnded,
  isRetryable,
  type RunAgent,
  type RunPhase,
  type RunState,
} from "./runModel.js";
export { foldApproval, markAnswered } from "./approvals.js";
export type * from "./transport.js";
