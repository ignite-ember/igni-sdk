/**
 * The conversation as a virtualized list that follows its end while the run
 * streams, with the typing indicator under the last row and the button back
 * to the end when the person has scrolled away. Adapted from igni-app
 * (`components/ConversationList.tsx`), less its window model, activity groups
 * and workflow chips.
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";

import { ChatItemView, type ChatSlots } from "./ChatItemView.js";
import { ArrowDownIcon } from "./Icons.js";
import type { ChatItem } from "./model.js";
import { Button } from "./page/Button.js";

/** How far past the viewport Virtuoso renders, each way. */
const OVERSCAN = { top: 400, bottom: 800 } as const;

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

export interface ConversationListProps {
  items: readonly ChatItem[];
  running: boolean;
  slots?: ChatSlots;
  /** Shown while there is nothing yet. */
  empty?: React.ReactNode;
}

export function ConversationList({ items, running, slots, empty }: ConversationListProps) {
  const listRef = useRef<VirtuosoHandle>(null);
  const [atBottom, setAtBottom] = useState(true);
  const components = useMemo(() => ({ Footer: () => <TypingFooter running={running} /> }), [running]);
  const toEnd = useCallback(() => {
    listRef.current?.scrollToIndex({ index: items.length - 1, align: "end", behavior: "auto" });
  }, [items.length]);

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
