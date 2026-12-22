"use client";
/**
 * One conversation row, drawn by its item's kind (igni-app
 * `chatItems/ChatItemView.tsx`), with the host's slots: a renderer per tool
 * name for its result, an approval card of its own, and one for Visualize.
 */

import { memo, type ReactNode } from "react";

import type { ApprovalDecision } from "./events.js";
import { useChatFeatures } from "./features.js";
import { ApprovalCard, type ApprovalCardProps } from "./items/ApprovalCard.js";
import { AssistantMessage } from "./items/AssistantMessage.js";
import type { InterruptedHandlers } from "./items/AssistantMessage.js";
import { PlanCard } from "./items/PlanCard.js";
import { ErrorLine, InfoLine } from "./items/SimpleItems.js";
import { ThinkingBlock } from "./items/ThinkingBlock.js";
import { ToolCard } from "./items/ToolCardView.js";
import { UserMessage } from "./items/UserMessage.js";
import type { ChatItem, ToolItem, VisualizationItem } from "./model.js";

/** A host's own drawing of one tool's call and result. Return null to fall
 *  back to the default card. */
export type ToolRenderer = (call: ToolItem) => ReactNode;

/** The slots and actions a row is drawn with. Pass one stable object. */
export interface ChatSlots {
  /** By tool name, as the model called it: `{ preview_changes: (call) => <Preview … /> }`. */
  renderTool?: Readonly<Record<string, ToolRenderer>>;
  /** Draws every approval card instead of the default one. */
  renderApproval?: (props: ApprovalCardProps) => ReactNode;
  /** Draws a Visualize card: `@ignite-ember/chat-react/visualize`'s `VisualizationCard`. */
  renderVisualization?: (item: VisualizationItem) => ReactNode;
  /** Sends one approval card's answers. */
  onApprove?: (itemId: number, runId: string, decisions: ApprovalDecision[]) => void;
  /** The cut-off reply's recovery actions. */
  interrupted?: InterruptedHandlers;
  /** A submitted plan's two decisions. */
  onPlan?: (runId: string, decision: "approve" | "dismiss") => void;
}

const NO_SLOTS: ChatSlots = Object.freeze({});

function Tool({ item, slots, card }: { item: ToolItem; slots: ChatSlots; card: boolean }) {
  const own = slots.renderTool?.[item.name]?.(item);
  return own ?? (card ? <ToolCard item={item} /> : null);
}

/** One row of the conversation, drawn by its kind with the host's slots. */
export const ChatItemView = memo(function ChatItemView({
  item,
  slots = NO_SLOTS,
}: {
  item: ChatItem;
  slots?: ChatSlots;
}) {
  const features = useChatFeatures();
  switch (item.kind) {
    case "user":
      return <UserMessage item={item} />;
    case "assistant":
      return <AssistantMessage item={item} actions={slots.interrupted} />;
    case "thinking":
      return features.thinking ? <ThinkingBlock text={item.text} /> : null;
    case "tool":
      return <Tool item={item} slots={slots} card={features.toolCards} />;
    case "info":
      return <InfoLine item={item} />;
    case "error":
      return <ErrorLine item={item} />;
    case "approval": {
      const onDecide = (decisions: ApprovalDecision[]) => slots.onApprove?.(item.id, item.runId, decisions);
      return slots.renderApproval ? <>{slots.renderApproval({ item, onDecide })}</> : <ApprovalCard item={item} onDecide={onDecide} />;
    }
    case "plan":
      if (!features.plans) return null;
      return (
        <PlanCard
          item={item}
          onApprove={() => slots.onPlan?.(item.runId, "approve")}
          onReject={() => slots.onPlan?.(item.runId, "dismiss")}
        />
      );
    case "visualization":
      return slots.renderVisualization ? <>{slots.renderVisualization(item)}</> : null;
  }
});
