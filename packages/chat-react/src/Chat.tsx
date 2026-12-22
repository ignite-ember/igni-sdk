/**
 * The styled default: a thread list (when the transport lists threads), the
 * conversation, and the composer, over one `ChatTransport`. Every part is
 * exported on its own for a host that lays them out differently.
 */

import { useEffect, useMemo, type ReactNode } from "react";

import type { ChatSlots, ToolRenderer } from "./ChatItemView.js";
import { Composer } from "./Composer.js";
import { ConversationList } from "./ConversationList.js";
import type { ApprovalCardProps } from "./items/ApprovalCard.js";
import type { VisualizationItem } from "./model.js";
import { ThreadList } from "./ThreadList.js";
import type { ChatTransport } from "./transport.js";
import { useChat, type Fold } from "./useChat.js";

export interface ChatProps {
  transport: ChatTransport;
  /** By tool name, as the model called it: the host's own drawing of its result. */
  renderTool?: Readonly<Record<string, ToolRenderer>>;
  /** Draws every approval card instead of the default. */
  renderApproval?: (props: ApprovalCardProps) => ReactNode;
  /** Draws Visualize cards (`@ignite-ember/chat-react/visualize`). */
  renderVisualization?: (item: VisualizationItem) => ReactNode;
  /** Folds events the package does not draw itself (`foldVisualizeEvent`). */
  fold?: Fold;
  /** Hide the thread list even when the transport lists threads. */
  hideThreads?: boolean;
  placeholder?: string;
  /** Shown while the conversation is empty. */
  empty?: ReactNode;
  /** `light` or `dark`; left out, the host's `[data-theme]` decides. */
  theme?: "light" | "dark";
}

export function Chat({
  transport,
  renderTool,
  renderApproval,
  renderVisualization,
  fold,
  hideThreads = false,
  placeholder,
  empty,
  theme,
}: ChatProps) {
  const chat = useChat(transport, { fold });
  const { refreshThreads, approve, retry, decidePlan } = chat;
  const listsThreads = !hideThreads && Boolean(transport.listThreads);

  useEffect(() => {
    if (listsThreads) void refreshThreads();
  }, [listsThreads, refreshThreads]);

  const slots = useMemo<ChatSlots>(
    () => ({
      renderTool,
      renderApproval,
      renderVisualization,
      onApprove: (itemId, runId, decisions) => void approve(itemId, runId, decisions),
      interrupted: { retry: () => void retry() },
      onPlan: (runId, decision) => void decidePlan(runId, decision),
    }),
    [renderTool, renderApproval, renderVisualization, approve, retry, decidePlan],
  );

  return (
    <div className="igni-chat" data-theme={theme}>
      {listsThreads && (
        <nav className="igni-chat-threads">
          <ThreadList threads={chat.threads} current={chat.threadId} onOpen={(id) => void chat.openThread(id)} />
        </nav>
      )}
      <section className="igni-chat-main">
        <ConversationList items={chat.state.items} running={chat.state.running} slots={slots} empty={empty} />
        <Composer
          running={chat.state.running}
          onSend={(text, attachments) => void chat.send(text, attachments)}
          onStop={() => void chat.stop()}
          onUpload={chat.upload}
          placeholder={placeholder}
        />
      </section>
    </div>
  );
}
