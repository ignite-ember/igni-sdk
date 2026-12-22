/**
 * The event shapes written out in `events.ts` stay those of igni-client's
 * generated `ServerEvent`: every assignment here is checked by `tsc` (the
 * repository's typecheck), so a field igni renames or retypes fails the build.
 */
import type * as Igni from "@ignite-ember/igni-client";
import { describe, expect, it } from "vitest";

import type * as Chat from "./events.js";

type Assignable<From, To> = [From] extends [To] ? true : false;

const checks: true[] = [
  true as Assignable<Igni.ContentDelta, Chat.ContentDelta>,
  true as Assignable<Igni.ToolStarted, Chat.ToolStarted>,
  true as Assignable<Igni.ToolCompleted, Chat.ToolCompleted>,
  true as Assignable<Igni.ToolError, Chat.ToolError>,
  true as Assignable<Igni.RunStarted, Chat.RunStarted>,
  true as Assignable<Igni.RunCompleted, Chat.RunCompleted>,
  true as Assignable<Igni.StreamingDone, Chat.StreamingDone>,
  true as Assignable<Igni.RunError, Chat.RunError>,
  true as Assignable<Igni.RunPaused, Chat.RunPaused>,
  true as Assignable<Igni.Requirement, Chat.Requirement>,
  true as Assignable<Igni.RequirementDetails, Chat.RequirementDetails>,
  true as Assignable<Igni.RequirementResolved, Chat.RequirementResolved>,
  true as Assignable<Igni.InfoMessage, Chat.InfoMessage>,
  true as Assignable<Igni.ErrorMessage, Chat.ErrorMessage>,
  true as Assignable<Igni.StreamEnd, Chat.StreamEnd>,
  true as Assignable<Igni.PushNotification, Chat.PushNotification>,
  true as Assignable<Igni.SessionListEntry, Chat.Thread>,
];

describe("the chat's event shapes", () => {
  it("are igni-client's (checked by tsc)", () => {
    expect(checks.every(Boolean)).toBe(true);
  });
});
