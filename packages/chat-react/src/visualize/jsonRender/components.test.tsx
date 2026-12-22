// @vitest-environment jsdom
/**
 * Every catalog component draws from the catalog's own example: the example
 * is what igni's visualizer agent is shown, so a component that cannot draw
 * it would fail the first card the agent makes with it. Form fields and
 * actions also send what the person did as an action.
 */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Spec } from "@json-render/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { JsonRenderView, type CardDrawResult } from "../JsonRenderView.js";
import { catalog } from "./catalog.js";

afterEach(cleanup);

type Entry = { example?: Record<string, unknown> };
const components = catalog.data.components as Record<string, Entry>;

/** A card of one element, with a text child for the components that hold others. */
function single(type: string, props: Record<string, unknown>): Spec {
  return {
    root: "el",
    elements: {
      el: { type, props, children: ["child"] },
      child: { type: "Text", props: { text: "inside" }, children: [] },
    },
  } as Spec;
}

describe("every catalog component", () => {
  it.each(Object.keys(components))("%s draws its catalog example", (type) => {
    const results: CardDrawResult[] = [];
    const { container } = render(
      <JsonRenderView spec={single(type, components[type]!.example ?? {})} onDrawResult={(r) => results.push(r)} />,
    );
    expect(container.querySelector(".jr-unknown, .jr-element-failed")).toBeNull();
    expect(results.at(-1)?.failed ?? []).toEqual([]);
    expect(container.innerHTML).not.toBe("");
  });
});

describe("what the person does in a card", () => {
  async function interact(type: string, props: Record<string, unknown>, act_: (root: HTMLElement) => void) {
    const dispatch = vi.fn(async () => ({}));
    const spec = {
      root: "el",
      elements: { el: { type, props, children: [], on: { change: { action: "picked" }, toggle: { action: "picked" }, select: { action: "picked" }, press: { action: "picked" }, click: { action: "picked" } } } },
    } as unknown as Spec;
    const { container } = render(<JsonRenderView spec={spec} onDispatchAction={dispatch} />);
    await act(async () => act_(container));
    return container;
  }

  it.each(["Input", "Textarea"])("%s takes text", async (type) => {
    await interact(type, components[type]!.example ?? {}, (root) => {
      const field = root.querySelector("input, textarea") as HTMLInputElement;
      fireEvent.change(field, { target: { value: "typed" } });
      fireEvent.blur(field);
    });
  });

  it.each(["Select", "Checkbox", "Radio", "Toggle", "ToggleGroup", "Slider", "DatePicker"])(
    "%s takes a choice",
    async (type) => {
      if (!components[type]) return;
      await interact(type, components[type]!.example ?? {}, (root) => {
        for (const field of root.querySelectorAll("input, select")) {
          fireEvent.change(field, { target: { value: (field as HTMLInputElement).value || "1", checked: true } });
          fireEvent.click(field);
        }
        for (const button of root.querySelectorAll("button")) fireEvent.click(button);
      });
    },
  );

  it.each(Object.keys(components).filter((t) => /Button|Link|Tabs|Pagination|Accordion|Collapsible|Dialog|Popover|Dropdown|Menu/.test(t)))(
    "%s answers a press",
    async (type) => {
      const root = await interact(type, components[type]!.example ?? {}, (r) => {
        for (const el of r.querySelectorAll("button, a, [role=tab], summary")) fireEvent.click(el);
        for (const el of r.querySelectorAll("button, a, [role=tab]")) fireEvent.keyDown(el, { key: "Enter" });
      });
      expect(root.innerHTML).not.toBe("");
    },
  );
});
