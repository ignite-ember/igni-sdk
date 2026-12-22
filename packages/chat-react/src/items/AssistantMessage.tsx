"use client";
/** The agent's reply, with the recovery banner when its run was cut off.
 *  Copied from igni-app (`chatItems/AssistantMessage.tsx`). */

import { memo } from "react";

import { ChatMarkdown } from "../markdown/ChatMarkdown.js";
import type { AssistantItem } from "../model.js";
import { InterruptedBanner } from "./InterruptedBanner.js";

/** What the person can do with a reply whose run was cut off, given the reply's item id. */
export interface InterruptedHandlers {
  retry?: (itemId: number) => void;
  discard?: (itemId: number) => void;
  editPrompt?: (itemId: number) => void;
}

/** The agent's reply as Markdown, with the recovery banner when its run was cut off. */
export const AssistantMessage = memo(function AssistantMessage({
  item,
  actions,
}: {
  item: AssistantItem;
  actions?: InterruptedHandlers;
}) {
  const bound = {
    retry: actions?.retry && (() => actions.retry!(item.id)),
    discard: actions?.discard && (() => actions.discard!(item.id)),
    editPrompt: actions?.editPrompt && (() => actions.editPrompt!(item.id)),
  };
  return (
    <div className="msg-assistant">
      <div className="msg-assistant-body">
        <ChatMarkdown text={item.text} />
      </div>
      {item.interrupted && <InterruptedBanner reason={item.interrupted} actions={bound} />}
    </div>
  );
});
