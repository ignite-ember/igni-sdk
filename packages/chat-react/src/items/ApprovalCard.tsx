"use client";
/**
 * A paused run's tool calls, asked about in the conversation: one card that
 * steps through each call and sends every answer in one batch. Adapted from
 * igni-app's `HitlDialog` (which lives in the composer): the same choices
 * (allow once, always, similar; reject), drawn in the stream, and kept there
 * once answered or withdrawn. A host draws its own with `renderApproval`.
 */

import { useEffect, useRef, useState } from "react";

import type { ApprovalDecision, JsonValue, Requirement } from "../events.js";
import type { ApprovalItem } from "../model.js";
import { Button } from "../page/Button.js";
import { ApprovalEdit, changedKeys } from "./ApprovalEdit.js";
import { HitlArgsView } from "./HitlArgsView.js";

/** What an approval card is given: the item, and the answer to send. */
export interface ApprovalCardProps {
  item: ApprovalItem;
  onDecide: (decisions: ApprovalDecision[]) => void;
}

const STATE_TEXT: Record<Exclude<ApprovalItem["state"], "pending">, string> = {
  answered: "Answered",
  withdrawn: "No longer waiting",
};

/** "igni → safety check" from the path igni sends; "" when there is none. */
function agentPath(path: string[] | undefined): string {
  return (path ?? []).filter(Boolean).join(" → ");
}

/** The default approval card: steps through each waiting call, then sends every answer at once.
 *  An `editable` call can be allowed once with changed arguments ("Edit"). */
export function ApprovalCard({ item, onDecide }: ApprovalCardProps) {
  const [index, setIndex] = useState(0);
  const [decisions, setDecisions] = useState<ApprovalDecision[]>([]);
  const [editing, setEditing] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const reopen = useRef(false);
  const requirements = item.requirements;

  // igni refused the changed arguments: the card starts over, every call waiting again.
  useEffect(() => {
    if (!item.refusal) return;
    setIndex(0);
    setDecisions([]);
    setEditing(false);
  }, [item.refusal]);

  useEffect(() => {
    if (!editing && reopen.current) {
      reopen.current = false;
      card.current?.querySelector<HTMLElement>("[data-approval-edit]")?.focus();
    }
  }, [editing]);

  const req: Requirement | undefined = requirements[index];
  if (!req) return null;
  const waiting = item.state === "pending";
  const args = (req.tool_args ?? {}) as Record<string, JsonValue>;
  const canEdit = waiting && !!req.editable && Object.keys(args).length > 0;
  const changes = item.changes ?? {};
  const changed = Object.keys(changes).length > 0;

  const decide = (
    action: ApprovalDecision["action"],
    choice: ApprovalDecision["choice"],
    editedArgs?: Record<string, JsonValue>,
  ) => {
    const answer: ApprovalDecision = { requirement_id: req.requirement_id ?? "", action, choice };
    const next = [...decisions, editedArgs ? { ...answer, edited_args: editedArgs } : answer];
    setEditing(false);
    if (index + 1 >= requirements.length) {
      onDecide(next);
    } else {
      setDecisions(next);
      setIndex(index + 1);
    }
  };

  const allowEdited = (edited: Record<string, JsonValue>) => {
    // Nothing changed: the call runs as the model asked.
    if (JSON.stringify(edited) === JSON.stringify(args)) decide("confirm", "once");
    else decide("confirm", "once", edited);
  };

  return (
    <div className={`hitl-inline approval-card approval-card--${item.state}`} ref={card}>
      <div className="hitl-card">
        <div className="dialog-title">
          <span className={`tool-status ${waiting ? "running" : "done"}`} />
          Allow {req.friendly_name || req.tool_name}?
          {requirements.length > 1 && (
            <span className="approval-card-count">
              {index + 1}/{requirements.length}
            </span>
          )}
          {item.state !== "pending" && (
            <span className="approval-card-state">
              {item.state === "answered" && changed ? "Approved with changes" : STATE_TEXT[item.state]}
            </span>
          )}
          {req.tool_name && (
            <span className="approval-card-tool" aria-hidden="true">
              {req.tool_name}
            </span>
          )}
        </div>
        {agentPath(req.agent_path) && (
          <div className="dialog-sub">
            Requested by <span className="hitl-agent-path">{agentPath(req.agent_path)}</span>
          </div>
        )}
        {req.details_pending ? (
          <div className="dialog-sub hitl-explaining" role="status">
            <span className="hitl-explaining-spinner" aria-hidden="true" />
            Working out what this call would do…
          </div>
        ) : (
          req.details && <div className="dialog-sub">{req.details}</div>
        )}
        {waiting && item.refusal && (
          <div className="approval-edit-refused" role="alert">
            Your changes were not accepted: {item.refusal}
          </div>
        )}
        {editing ? (
          <ApprovalEdit
            key={req.requirement_id}
            args={args}
            onAllow={allowEdited}
            onCancel={() => {
              reopen.current = true;
              setEditing(false);
            }}
          />
        ) : (
          <HitlArgsView
            args={(changes[req.requirement_id ?? ""]?.after ?? req.tool_args) as Record<string, unknown> | undefined}
          />
        )}
        {waiting && !editing ? (
          <div className="dialog-actions approval-card-actions">
            <Button variant="primary" onClick={() => decide("confirm", "once")}>
              Allow once
            </Button>
            <Button onClick={() => decide("confirm", "always")}>Always allow</Button>
            <Button onClick={() => decide("confirm", "similar")}>Allow similar</Button>
            {canEdit && (
              <Button data-approval-edit="" onClick={() => setEditing(true)} aria-label="Edit the arguments, then allow once">
                Edit
              </Button>
            )}
            <Button variant="danger" onClick={() => decide("reject", "once")}>
              Reject
            </Button>
          </div>
        ) : null}
        {!waiting && changed && (
          <details className="approval-changes">
            <summary>What changed</summary>
            {Object.entries(changes).map(([id, change]) => (
              <dl className="approval-changes-list" key={id}>
                {changedKeys(change.before, change.after).map((key) => (
                  <div className="approval-changes-row" key={key}>
                    <dt>{key}</dt>
                    <dd>
                      <span className="approval-changes-before">{JSON.stringify(change.before?.[key] ?? null)}</span>
                      <span aria-hidden="true"> → </span>
                      <span className="approval-changes-sr"> changed to </span>
                      <span className="approval-changes-after">{JSON.stringify(change.after?.[key] ?? null)}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            ))}
          </details>
        )}
      </div>
    </div>
  );
}
