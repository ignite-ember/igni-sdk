/**
 * The approval questions a running workflow asks. A workflow's agent calls
 * pause the way a chat run does (`run_paused`), so the screen keeps the same
 * `ApprovalItem`s the chat draws, and answers them through the same card.
 */

import type { ApprovalDecision } from "../events.js";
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
        const id = event.requirement_id ?? "";
        const asks = item.requirements.some((r) => r.requirement_id === id);
        if (!asks) return item;
        const changed = event.edited
          ? { ...item, changes: { ...item.changes, [id]: { before: event.original_args ?? null, after: event.edited_args ?? null } } }
          : item;
        if (item.state !== "pending") return changed;
        const resolved = [...item.resolved, id];
        const all = item.requirements.every((r) => resolved.includes(r.requirement_id ?? ""));
        return { ...changed, resolved, state: all ? "withdrawn" : "pending" };
      });
    case "error": {
      // igni refused changed arguments: the question that sent them waits again.
      if (event.code !== "edit_refused") return [...items];
      let index = -1;
      items.forEach((item, i) => {
        if (item.editsSent?.length) index = i;
      });
      if (index < 0) return [...items];
      return items.map((item, i) =>
        i === index ? { ...item, state: "pending", editsSent: [], refusal: event.text ?? "" } : item,
      );
    }
    default:
      return [...items];
  }
}

/** The questions with one marked answered here; changed arguments wait for igni's word. */
export function markAnswered(
  items: readonly ApprovalItem[],
  id: number,
  decisions: readonly ApprovalDecision[] = [],
): ApprovalItem[] {
  const editsSent = decisions.filter((d) => d.edited_args).map((d) => d.requirement_id);
  return items.map((item) => {
    if (item.id !== id) return item;
    const { refusal: _refusal, ...rest } = item;
    return { ...rest, state: "answered", editsSent };
  });
}
