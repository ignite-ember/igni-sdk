// @vitest-environment jsdom
/**
 * The Visualize entry: `orchestrate_event` pushes fold into a card that
 * redraws in place, and the card draws a spec; the catalog is the app's own.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { reduce, EMPTY, type ChatState } from "../reducer.js";
import type { ChatEvent } from "../events.js";
import { catalog, foldVisualizeEvent, VisualizationCard } from "./index.js";

afterEach(cleanup);

function delta(json: string, extra: Record<string, unknown> = {}): ChatEvent {
  return {
    type: "push_notification",
    channel: "orchestrate_event",
    payload: { type: "visualization_delta", spec_id: "v1", json, ...extra },
  };
}

const fold = (events: ChatEvent[]): ChatState =>
  events.reduce((s, e) => foldVisualizeEvent(reduce(s, e), e), EMPTY);

const SPEC = JSON.stringify({
  root: "card",
  elements: {
    card: { type: "Card", props: { title: "Open risks" }, children: ["t"] },
    t: { type: "Text", props: { text: "Twelve are overdue" } },
  },
});

describe("folding Visualize pushes", () => {
  it("draws a card from the first delta that parses, and redraws it in place", () => {
    const s = fold([delta('{"root":"card","ele'), delta(SPEC.slice(0, -20)), delta(SPEC, { final: true, revision: 1, title: "Risks" })]);
    expect(s.items).toHaveLength(1);
    expect(s.items[0]).toMatchObject({ kind: "visualization", specId: "v1", final: true, revision: 1, title: "Risks" });
  });

  it("leaves every other event and push alone", () => {
    const s = fold([
      { type: "content_delta", text: "hi" },
      { type: "push_notification", channel: "orchestrate_event", payload: { type: "agent_started" } },
      { type: "push_notification", channel: "todos_updated", payload: {} },
    ]);
    expect(s.items.map((it) => it.kind)).toEqual(["assistant"]);
  });
});

describe("the card", () => {
  it("draws the spec's elements", () => {
    const s = fold([delta(SPEC, { final: true, revision: 1 })]);
    const item = s.items[0];
    if (item?.kind !== "visualization") throw new Error("no card");
    render(<VisualizationCard item={item} />);
    expect(screen.getByText("Twelve are overdue")).toBeTruthy();
  });

  it("uses the app's catalog, byte for byte", () => {
    // The catalog is what igni's visualizer agent is told it may draw (igni-app
    // scripts/gen-visualizer-prompt.ts): a copy that drifted would draw cards the
    // model was never told of, or refuse ones it was. This is the sha256 of
    // igni-app's components/jsonRender/catalog.ts at 89202aa9; copy the file again
    // when igni changes it, and this hash with it.
    const source = readFileSync(resolve(__dirname, "jsonRender/catalog.ts"));
    expect(createHash("sha256").update(source).digest("hex")).toBe(
      "3aecd974e94ddb88f960236168b1812f26b433f220fe318bccb2cbc9fbb09997",
    );
    expect(Object.keys(catalog.data.components)).toHaveLength(39);
  });
});
