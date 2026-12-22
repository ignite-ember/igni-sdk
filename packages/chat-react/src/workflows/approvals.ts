/**
 * The approval questions a running workflow asks. A workflow's agent calls
 * pause the way a chat run does (`run_paused`), so the screen keeps the same
 * `ApprovalItem`s the chat draws, and answers them through the same card.
 */

import type { ApprovalItem } from "../model.js";
import type { WorkflowApprovalEvent } from "./transport.js";

/** The questions with one approval event folded in; ids count up from 1. */
export function foldApproval(items: readonly ApprovalItem[], event: WorkflowApprovalEvent): ApprovalItem[] {
  switch (event.type) {
    case "run_paused": {
      const requirements = event.requirements ?? [];
      if (requirements.length === 0) return [...items];
      const id = items.reduce((max, item) => Math.max(max, item.id), 0) + 1;
      return [...items, { kind: "approval", id, runId: event.run_id ?? "", requirements, state: "pending", resolved: [] }];
    }
    case "requirement_details":
      return items.map((item) => ({
        ...item,
        requirements: item.requirements.map((r) =>
          r.requirement_id === event.requirement_id ? { ...r, details: event.details, details_pending: false } : r,
        ),
      }));
    case "requirement_resolved":
      return items.map((item) => {
        const asks = item.requirements.some((r) => r.requirement_id === event.requirement_id);
        if (!asks || item.state !== "pending") return item;
        const resolved = [...item.resolved, event.requirement_id ?? ""];
        const all = item.requirements.every((r) => resolved.includes(r.requirement_id ?? ""));
        return { ...item, resolved, state: all ? "withdrawn" : "pending" };
      });
    default:
      return [...items];
  }
}

/** The questions with one marked answered here. */
export function markAnswered(items: readonly ApprovalItem[], id: number): ApprovalItem[] {
  return items.map((item) => (item.id === id ? { ...item, state: "answered" } : item));
}
