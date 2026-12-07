// How the tool calls in an app's VMs are approved: the policy its org admin sets.

import type { App } from "./app.js";
import { parsed } from "./spaces.js";

/** `ask` a connected client, decide by the group's `rules`, or approve every call in the `sandbox`. */
export type ApprovalsPolicy = "ask" | "rules" | "sandbox";

/** The app's policy, as its org admin set it. */
export interface AppApprovals {
  approvals: ApprovalsPolicy;
}

/**
 * Read the approvals policy of the app's VMs, its spaces' included. A workflow run may take
 * its own (`session.workflows.run(name, args, "sandbox")`), never looser than this.
 */
export class ApprovalPolicies {
  constructor(private readonly app: App) {}

  /** The app's policy, which its org admin sets. */
  async get(): Promise<AppApprovals> {
    const what = "reading the app's approvals";
    const path = `/v1/apps/${encodeURIComponent(this.app.appId)}/approvals`;
    return parsed<AppApprovals>(await this.app.request("GET", path, { what }), what);
  }
}
