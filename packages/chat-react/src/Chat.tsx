/**
 * The styled default: a thread list (when the transport lists threads), the
 * conversation, and the composer, over one `ChatTransport`. Every part is
 * exported on its own for a host that lays them out differently.
 */

import { useEffect, useMemo, type ReactNode } from "react";

import type { ChatSlots, ToolRenderer } from "./ChatItemView.js";
import { Composer } from "./Composer.js";
import { ConversationList } from "./ConversationList.js";
import { ChatFeaturesContext, chatFeatures, type ChatFeatures } from "./features.js";
import type { ApprovalCardProps } from "./items/ApprovalCard.js";
import type { Attachment, VisualizationItem } from "./model.js";
import { ThreadList } from "./ThreadList.js";
import { tokenStyle, type ChatTokens } from "./tokens.js";
import type { ChatTransport } from "./transport.js";
import { useChat, type Fold } from "./useChat.js";

/** What a host's home page can do: start the conversation. */
export interface ChatHomeContext {
  /** Sends a first message, as if the person had written it. */
  send: (text: string, attachments?: Attachment[]) => void;
}

/** What `<Chat>` is drawn over and with: the transport, the slots, the home page, the parts shown and the theme. */
export interface ChatProps {
  /** How the chat reaches the host's backend. */
  transport: ChatTransport;
  /** By tool name, as the model called it: the host's own drawing of its result. */
  renderTool?: Readonly<Record<string, ToolRenderer>>;
  /** Draws every approval card instead of the default. */
  renderApproval?: (props: ApprovalCardProps) => ReactNode;
  /** Draws Visualize cards (`@ignite-ember/chat-react/visualize`). */
  renderVisualization?: (item: VisualizationItem) => ReactNode;
  /** Folds events the package does not draw itself (`foldVisualizeEvent`). */
  fold?: Fold;
  /** Hide the thread list even when the transport lists threads. Same as `features={{ threads: false }}`. */
  hideThreads?: boolean;
  /** The composer's placeholder; "Ask anything" by default. */
  placeholder?: string;
  /** The page shown while the conversation is empty; a function gets `send` to start it. */
  home?: ReactNode | ((chat: ChatHomeContext) => ReactNode);
  /** Prompts offered on the empty page, under `home`; a click sends one. */
  suggestions?: readonly string[];
  /** Shown while the conversation is empty. Superseded by `home`. */
  empty?: ReactNode;
  /** The parts to turn off, such as `{ attachments: false, thinking: false }`; every part is on by default. */
  features?: Partial<ChatFeatures>;
  /** The host's own controls in the composer, left of the text. */
  composerStart?: ReactNode;
  /** The host's own controls in the composer, right of the text. */
  composerEnd?: ReactNode;
  /** The theme tokens, written on the chat's root (`--igni-chat-*`; README, "Theming"). */
  tokens?: Partial<ChatTokens>;
  /** `light` or `dark`; left out, the host's `[data-theme]` decides. */
  theme?: "light" | "dark";
  /** Added to the root's `igni-chat` class. */
  className?: string;
}

/** igni's chat window: thread list, conversation and composer over one transport. */
export function Chat({
  transport,
  renderTool,
  renderApproval,
  renderVisualization,
  fold,
  hideThreads = false,
  placeholder,
  home,
  suggestions,
  empty,
  features: wanted,
  composerStart,
  composerEnd,
  tokens,
  theme,
  className,
}: ChatProps) {
  const chat = useChat(transport, { fold });
  const { refreshThreads, approve, retry, decidePlan, send } = chat;
  const features = useMemo(
    () => chatFeatures(hideThreads ? { ...wanted, threads: false } : wanted),
    // The switches by value, so an inline object does not redraw every row.
    [hideThreads, JSON.stringify(wanted ?? {})],
  );
  const listsThreads = features.threads && Boolean(transport.listThreads);

  useEffect(() => {
    if (listsThreads) void refreshThreads();
  }, [listsThreads, refreshThreads]);

  const slots = useMemo<ChatSlots>(
    () => ({
      renderTool,
      renderApproval,
      renderVisualization,
      onApprove: (itemId, runId, decisions) => void approve(itemId, runId, decisions),
      interrupted: features.retry ? { retry: () => void retry() } : undefined,
      onPlan: (runId, decision) => void decidePlan(runId, decision),
    }),
    [renderTool, renderApproval, renderVisualization, approve, retry, decidePlan, features.retry],
  );

  const start = (text: string, attachments: Attachment[] = []) => void send(text, attachments);
  const homePage =
    home === undefined && !suggestions?.length ? (
      empty
    ) : (
      <div className="chat-home">
        {typeof home === "function" ? home({ send: start }) : home}
        {suggestions && suggestions.length > 0 && (
          <div className="chat-home-suggestions">
            {suggestions.map((prompt) => (
              <button key={prompt} type="button" className="chat-home-suggestion" onClick={() => start(prompt)}>
                {prompt}
              </button>
            ))}
          </div>
        )}
      </div>
    );

  return (
    <ChatFeaturesContext.Provider value={features}>
      <div className={className ? `igni-chat ${className}` : "igni-chat"} data-theme={theme} style={tokenStyle(tokens)}>
        {listsThreads && (
          <nav className="igni-chat-threads">
            <ThreadList threads={chat.threads} current={chat.threadId} onOpen={(id) => void chat.openThread(id)} />
          </nav>
        )}
        <section className="igni-chat-main">
          <ConversationList items={chat.state.items} running={chat.state.running} slots={slots} empty={homePage} />
          <Composer
            running={chat.state.running}
            onSend={start}
            onStop={() => void chat.stop()}
            onUpload={chat.upload}
            placeholder={placeholder}
            start={composerStart}
            end={composerEnd}
          />
        </section>
      </div>
    </ChatFeaturesContext.Provider>
  );
}
