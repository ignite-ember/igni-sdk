// Approvals: a paused run's tool calls, and the answers that resume it.
//
// When the agent wants a tool that needs a person's yes, igni pauses the run and
// the stream yields an `ApprovalRequested`. Answer it in the loop — `allow()`,
// `deny()` or `decide()` — and the same loop carries on with the resumed run.
// A loop that ends without answering leaves the run waiting on igni's side.
// An approval that stops waiting before its answer counts — its run cancelled,
// or answered by another client first — yields an `ApprovalWithdrawn`, and the
// loop goes on; answering one never ends the loop with an error.
// A call whose `editable` is true can be allowed with changed arguments
// (`Decision.allowEdited`); if igni refuses them, the loop yields an
// `EditRefused` and the same approval waits for another answer.

import { ApprovalRequired } from "./errors.js";
import type { HitlDecision, JsonValue, Requirement, RunPaused } from "./models.generated.js";

/** How far an allowed call's answer reaches. */
export type Choice = "once" | "always" | "similar";
/** How far any answer reaches: a `Choice`, or `deny`. */
export type Scope = "once" | "always" | "similar" | "deny";

/** The answer to one tool call waiting for approval. */
export class Decision {
  constructor(
    readonly action: "confirm" | "reject",
    readonly choice: Scope = "once",
    /** The arguments to run the call with instead of the model's (an editable call, allowed once). */
    readonly editedArgs: Record<string, JsonValue> | null = null,
  ) {}

  /** Let the call run. `always`/`similar` save a permission rule. */
  static allow(choice: Choice = "once"): Decision {
    return new Decision("confirm", choice);
  }

  /** Let the call run once, with `editedArgs` instead of the model's arguments. */
  static allowEdited(editedArgs: Record<string, JsonValue>): Decision {
    return new Decision("confirm", "once", { ...editedArgs });
  }

  /** Refuse the call. `remember` saves a rule refusing it from now on. */
  static deny(remember = false): Decision {
    return new Decision("reject", remember ? "deny" : "once");
  }

  frame(requirementId: string): HitlDecision {
    const frame: HitlDecision = { type: "hitl_decision", requirement_id: requirementId, action: this.action, choice: this.choice };
    return this.editedArgs === null ? frame : { ...frame, edited_args: this.editedArgs };
  }
}

export type Answer = boolean | Decision;
export type Policy = boolean | ((req: Requirement) => Answer | Promise<Answer>);

type AnswerFn = (decisions: HitlDecision[]) => Promise<void>;

/** The run paused: these tool calls wait for a yes or a no. */
export class ApprovalRequested {
  readonly kind = "approvalRequested" as const;
  answered = false;
  private sending = false;

  constructor(
    readonly paused: RunPaused,
    private readonly answer: AnswerFn,
  ) {}

  get run_id(): string {
    return this.paused.run_id ?? "";
  }

  get requirements(): Requirement[] {
    return this.paused.requirements ?? [];
  }

  /** Let every call run. */
  async allow(choice: Choice = "once"): Promise<void> {
    await this.decide(new Map(this.requirements.map((r) => [r.requirement_id!, Decision.allow(choice)])));
  }

  /** Refuse every call. */
  async deny(remember = false): Promise<void> {
    await this.decide(
      new Map(this.requirements.map((r) => [r.requirement_id!, Decision.deny(remember)])),
    );
  }

  /** Answer each call by its `requirement_id`. Every one must be answered. */
  async decide(decisions: Map<string, Decision>): Promise<void> {
    if (this.answered || this.sending) {
      throw new Error("this approval was already answered");
    }
    const missing = this.requirements
      .map((r) => r.requirement_id ?? "")
      .filter((id) => !decisions.has(id));
    if (missing.length) {
      throw new Error(`every call needs an answer; missing ${JSON.stringify(missing)}`);
    }
    for (const r of this.requirements) {
      const decision = decisions.get(r.requirement_id!)!;
      if (decision.editedArgs === null) continue;
      if (!r.editable) {
        throw new Error(`the call ${r.requirement_id} cannot be edited`);
      }
      if (decision.action !== "confirm" || decision.choice !== "once") {
        throw new Error("edited arguments go with allowing the call once");
      }
    }
    const frames = this.requirements.map((r) => decisions.get(r.requirement_id!)!.frame(r.requirement_id!));
    this.sending = true;
    try {
      await this.answer(frames);
    } finally {
      this.sending = false;
    }
    this.answered = true;
  }
}

/**
 * An approval this run offered stopped waiting before its answer counted.
 *
 * Its run was cancelled, or another client answered it first: igni said so
 * (`requirement_resolved`) before the answer went, and nothing was sent, or it
 * refused the answer (an `error` with the `unknown_requirement` code). Nothing
 * ran on this answer; the loop carries on with what is still going.
 */
export class ApprovalWithdrawn {
  readonly kind = "approvalWithdrawn" as const;
  /** Not a wire message: the run's own word, so a loop can switch on `type` as on igni's. */
  readonly type = "approval_withdrawn" as const;

  constructor(
    /** The calls whose approval stopped waiting. */
    readonly requirementIds: string[],
    /** What igni said, or why nothing was sent. */
    readonly reason: string,
  ) {}
}

/**
 * igni refused an answer's edited arguments: nothing was answered, and the approval waits again.
 *
 * `reason` says which call and why (the arguments did not fit the tool's schema,
 * or the permission rules refuse the edited call). Answer `approval` again.
 */
export class EditRefused {
  readonly kind = "editRefused" as const;
  /** Not a wire message: the run's own word, so a loop can switch on `type` as on igni's. */
  readonly type = "edit_refused" as const;

  constructor(
    /** The same approval, open for another answer. */
    readonly approval: ApprovalRequested,
    /** What igni said. */
    readonly reason: string,
  ) {}
}

/** Answers every approval a run asks for with one `Policy`, as `ask(approve)` does. */
export class Approver {
  constructor(private readonly policy: Policy | null | undefined) {}

  async answer(request: ApprovalRequested): Promise<void> {
    if (this.policy === null || this.policy === undefined) {
      throw new ApprovalRequired(request.requirements);
    }
    const decisions = new Map<string, Decision>();
    for (const requirement of request.requirements) {
      decisions.set(requirement.requirement_id!, await this.decision(this.policy, requirement));
    }
    await request.decide(decisions);
  }

  private async decision(policy: Policy, requirement: Requirement): Promise<Decision> {
    let answer: Answer;
    if (typeof policy === "boolean") {
      answer = policy;
    } else {
      answer = await policy(requirement);
    }
    if (answer instanceof Decision) {
      return answer;
    }
    return answer ? Decision.allow() : Decision.deny();
  }
}
