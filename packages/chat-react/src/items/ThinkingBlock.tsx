"use client";
/** The model's reasoning, folded behind a toggle. Copied from igni-app
 *  (`chatItems/TranscriptCards.tsx`). */

import { memo, useState } from "react";

import { ChevronIcon } from "../Icons.js";

/** The model's thinking, collapsed to one line until the person opens it. */
export const ThinkingBlock = memo(function ThinkingBlock({ text }: { text: string }) {
  const [thinkingOpen, setThinkingOpen] = useState(false);
  return (
    <div>
      <button type="button" className="thinking-toggle" onClick={() => setThinkingOpen(!thinkingOpen)}>
        <ChevronIcon size={9} down={thinkingOpen} /> thinking…
      </button>
      {thinkingOpen && <div className="msg-thinking">{text}</div>}
    </div>
  );
});
