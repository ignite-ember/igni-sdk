"use client";
/**
 * The conversation as a virtualized list that follows its end while the run
 * streams, with the typing indicator under the last row and the button back
 * to the end when the person has scrolled away. Adapted from igni-app
 * (`components/ConversationList.tsx`), less its window model, activity groups
 * and workflow chips.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";

import { ChatItemView, type ChatSlots } from "./ChatItemView.js";
import { useChatFeatures, type ChatFeatures } from "./features.js";
import { ArrowDownIcon } from "./Icons.js";
import type { ChatItem } from "./model.js";
import { Button } from "./page/Button.js";
import { distanceFromEnd, useStickToBottom } from "./stickToBottom.js";

/** How far past the viewport Virtuoso renders, each way. */
const OVERSCAN = { top: 400, bottom: 800 } as const;

/** Whether a row draws anything with these parts turned off, so a hidden one takes no row. */
function shown(item: ChatItem, features: Readonly<ChatFeatures>, slots?: ChatSlots): boolean {
  switch (item.kind) {
    case "thinking":
      return features.thinking;
    case "plan":
      return features.plans;
    case "tool":
      return features.toolCards || Boolean(slots?.renderTool?.[item.name]);
    default:
      return true;
  }
}

function TypingFooter({ running }: { running: boolean }) {
  if (!running) return null;
  return (
    <div className="chat-row">
      <div className="typing-indicator" aria-live="polite">
        <span className="typing-dots">
          <span />
          <span />
          <span />
        </span>
        <span className="typing-label">Working</span>
      </div>
    </div>
  );
}

/** The rows to draw, whether a run is going, and the slots they are drawn with. */
export interface ConversationListProps {
  /** The rows, oldest first. */
  items: readonly ChatItem[];
  /** A run is going: the typing indicator shows under the last row. */
  running: boolean;
  /** The host's slots and the actions the rows answer with. */
  slots?: ChatSlots;
  /** Shown while there is nothing yet. */
  empty?: React.ReactNode;
  /** The open thread's id: rows of another thread are new to the list. */
  thread?: string | null;
}

/** The conversation as a list that follows its end while the run streams. */
export function ConversationList({ items: all, running, slots, empty, thread = null }: ConversationListProps) {
  const features = useChatFeatures();
  const items = useMemo(() => all.filter((item) => shown(item, features, slots)), [all, features, slots]);
  const listRef = useRef<VirtuosoHandle>(null);
  const [atBottom, setAtBottom] = useState(true);
  const components = useMemo(() => ({ Footer: () => <TypingFooter running={running} /> }), [running]);
  const follow = useStickToBottom();
  const toEnd = useCallback(() => {
    listRef.current?.scrollToIndex({ index: items.length - 1, align: "end", behavior: "auto" });
    follow.stick();
  }, [items.length, follow]);

  // A new approval needs the person: bring its bottom (its buttons) into view
  // unless they are reading more than a screen up; at the end, keep following it.
  const revealed = useRef(new Set<string>());
  useEffect(() => {
    let index = items.length - 1;
    for (; index >= 0; index--) {
      const item = items[index];
      if (item.kind === "approval" && item.state === "pending") break;
    }
    if (index < 0) return;
    const key = `${thread ?? ""}\u0000${items[index].id}`;
    if (revealed.current.has(key)) return;
    revealed.current.add(key);
    const scroller = follow.scroller();
    if (!follow.sticking() && scroller && distanceFromEnd(scroller) > scroller.clientHeight) return;
    listRef.current?.scrollToIndex({ index, align: "end", behavior: "auto" });
    if (index === items.length - 1) follow.stick();
  }, [items, follow, thread]);

  if (items.length === 0 && !running) {
    return <div className="conversation conversation--empty">{empty}</div>;
  }
  return (
    <div className="conversation">
      <Virtuoso
        ref={listRef}
        data={items as ChatItem[]}
        computeItemKey={(_index, item) => item.id}
        increaseViewportBy={OVERSCAN}
        // Never `smooth`, so streaming does not visibly chase tokens.
        followOutput={(isAtBottom) => (isAtBottom ? "auto" : false)}
        atBottomStateChange={setAtBottom}
        scrollerRef={follow.scrollerRef}
        components={components}
        itemContent={(_index, item) => (
          <div className="chat-row">
            <ChatItemView item={item} slots={slots} />
          </div>
        )}
      />
      {!atBottom && (
        <Button variant="icon" className="scroll-to-bottom" label="Jump to the end" onClick={toEnd}>
          <ArrowDownIcon />
        </Button>
      )}
    </div>
  );
}
