"use client";
// @ignite-ember/chat-react/visualize: igni's Visualize cards (json-render),
// copied from igni's app with its component catalog unchanged — the catalog is
// what igni's visualizer agent is told it may draw. Needs React 19
// (@json-render/react), so it is an entry of its own.
//
//   <Chat transport={t} fold={foldVisualizeEvent}
//         renderVisualization={(item) => <VisualizationCard item={item} />} />

import type { ChatEvent } from "../events.js";
import type { ChatState } from "../reducer.js";
import { foldVisualization } from "./visualizationStream.js";

export { VisualizationCard, type VisualizationHandlers } from "./VisualizationCard.js";
export { JsonRenderView, type CardDrawResult, type DispatchAction } from "./JsonRenderView.js";
export {
  applyVisualizationDelta,
  foldVisualization,
  parsePartialSpec,
  visualizationDeltaFromPayload,
  type VisualizationDeltaEvent,
  type VisualizationVerdictReport,
} from "./visualizationStream.js";
export { catalog } from "./jsonRender/catalog.js";

/** The `fold` for `useChat` / `<Chat>` that draws Visualize cards from
 *  `orchestrate_event` pushes. */
export function foldVisualizeEvent(state: ChatState, event: ChatEvent): ChatState {
  return event.type === "push_notification" ? foldVisualization(state, event.channel ?? "", event.payload) : state;
}
