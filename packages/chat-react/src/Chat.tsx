"use client";
/**
 * The styled default: a thread list (when the transport lists threads), the
 * conversation, and the composer, over one `ChatTransport`. Every part is
 * exported on its own for a host that lays them out differently.
 */

import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import type { ChatSlots, ToolRenderer } from "./ChatItemView.js";
import { Composer } from "./Composer.js";
import { ConversationList } from "./ConversationList.js";
import { ArrowRightIcon, CloseIcon, MenuIcon } from "./Icons.js";
import { ChatFeaturesContext, chatFeatures, type ChatFeatures } from "./features.js";
import type { ApprovalCardProps } from "./items/ApprovalCard.js";
import type { Attachment, VisualizationItem } from "./model.js";
import { ThreadList } from "./ThreadList.js";
import { tokenStyle, type ChatTokens } from "./tokens.js";
import type { ChatTransport } from "./transport.js";
import { useChat, type Fold } from "./useChat.js";
import type { ModeLabels, PickableMode } from "./modes.js";
import { ModeSwitch } from "./ModeSwitch.js";
import { useMode } from "./useMode.js";

/** What a host's home page can do: start the conversation. */
export interface ChatHomeContext {
  /** Sends a first message, as if the person had written it. */
  send: (text: string, attachments?: Attachment[]) => void;
}

/** How `<Chat>` lays itself out: `auto` follows its own width, `compact` is the narrow form, `full` the wide one. */
export type ChatLayout = "auto" | "compact" | "full";

/** Where a compact chat draws its thread-list toggle instead of its own bar: an element of the host's header (`<ChatLauncher>` provides its panel's). */
export const ChatBarContext = createContext<HTMLElement | null>(null);

/** Below this width (px) an `auto` chat takes its compact form. */
export const COMPACT_BELOW = 640;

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
  /** The heading over `suggestions` when there is no `home`; "How can I help?" by default. */
  greeting?: ReactNode;
  /** A line under the greeting, such as what the assistant knows about. */
  intro?: ReactNode;
  /** Drawn over the greeting, such as the host's logo; `<ChatLauncher>` passes its avatar. */
  mark?: ReactNode;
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
  /** The permission mode a thread is set to when it opens, if igni's policy and `allowedModes` allow it. */
  defaultMode?: PickableMode;
  /** The modes the switcher offers: Ask `default` and Strict `dontAsk` when left out; list Auto
   *  `bypassPermissions`, Plan `plan` or Accept edits `acceptEdits` to offer them. Only those igni's policy allows can be picked. */
  allowedModes?: readonly PickableMode[];
  /** The host's words for a mode that cannot be had (`modeLocked`) and a refused change (`modeRefused`). */
  labels?: ModeLabels;
  /** The mode, when the host holds it: the switcher shows it, a pick calls `onModeChange`, and igni is asked to follow. */
  mode?: PickableMode;
  /** Told of the mode the person picks; with `mode`, the host applies it. */
  onModeChange?: (mode: PickableMode) => void;
  /** Added to the root's `igni-chat` class. */
  className?: string;
  /** `compact` puts the thread list in a drawer and narrows the margins, for a widget or a side panel; `auto` (the default) does so below 640px. */
  layout?: ChatLayout;
}

/** The element's width, kept current; 0 until measured (and where there is no `ResizeObserver`). */
function useWidth(element: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return width;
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
  greeting,
  intro,
  mark,
  empty,
  features: wanted,
  composerStart,
  composerEnd,
  tokens,
  theme,
  className,
  layout = "auto",
  defaultMode,
  allowedModes,
  labels,
  mode,
  onModeChange,
}: ChatProps) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const width = useWidth(root);
  const compact = layout === "compact" || (layout === "auto" && width > 0 && width < COMPACT_BELOW);
  const [drawer, setDrawer] = useState(false);
  const drawerToggle = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const behind = useRef<HTMLDivElement>(null);
  const drawerId = useId();
  const hostBar = useContext(ChatBarContext);
  const chat = useChat(transport, { fold });
  const { refreshThreads, approve, retry, decidePlan, send } = chat;
  const features = useMemo(
    () => chatFeatures(hideThreads ? { ...wanted, threads: false } : wanted),
    // The switches by value, so an inline object does not redraw every row.
    [hideThreads, JSON.stringify(wanted ?? {})],
  );
  const listsThreads = features.threads && Boolean(transport.listThreads);
  const modes = useMode(transport, chat.threadId, chat.modeChanges, {
    enabled: features.modeSwitch,
    defaultMode,
    allowedModes,
    labels,
    mode,
    onModeChange,
  });

  useEffect(() => {
    if (listsThreads) void refreshThreads();
  }, [listsThreads, refreshThreads]);

  // A run that ends may have made a thread, or named or moved one: the list is read again then.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !chat.state.running && listsThreads) void refreshThreads();
    wasRunning.current = chat.state.running;
  }, [chat.state.running, listsThreads, refreshThreads]);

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
  const focusComposer = () => root?.querySelector<HTMLTextAreaElement>(".composer-input")?.focus();
  // The home page goes when the conversation starts: the person carries on in the composer.
  const startHere = (text: string, attachments: Attachment[] = []) => {
    start(text, attachments);
    focusComposer();
  };
  const showGreeting = greeting !== undefined || (home === undefined && Boolean(suggestions?.length));
  const homePage =
    home === undefined && !suggestions?.length ? (
      empty
    ) : (
      <div className="chat-home">
        {showGreeting && (
          <div className="chat-home-head">
            {mark && <div className="chat-home-mark">{mark}</div>}
            <h2 className="chat-home-greeting">{greeting ?? "How can I help?"}</h2>
            {intro && <p className="chat-home-intro">{intro}</p>}
          </div>
        )}
        {typeof home === "function" ? home({ send: startHere }) : home}
        {suggestions && suggestions.length > 0 && (
          <div className="chat-home-suggestions">
            {suggestions.map((prompt) => (
              <button key={prompt} type="button" className="chat-home-suggestion" onClick={() => startHere(prompt)}>
                <span className="chat-home-suggestion-text">{prompt}</span>
                <span className="chat-home-suggestion-arrow" aria-hidden="true">
                  <ArrowRightIcon />
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    );

  const drawerOpen = compact && drawer;
  const closeDrawer = () => {
    setDrawer(false);
    drawerToggle.current?.focus();
  };
  // Escape closes the drawer first, wherever in the chat the focus is (the toggle included).
  const onRootKey = (e: KeyboardEvent) => {
    if (drawerOpen && e.key === "Escape" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      closeDrawer();
    }
  };
  useEffect(() => {
    if (!compact) setDrawer(false);
  }, [compact]);
  useEffect(() => {
    if (!drawerOpen) return;
    const first = drawerRef.current?.querySelector<HTMLElement>(".thread-list-item") ?? drawerRef.current?.querySelector<HTMLElement>("button");
    first?.focus();
  }, [drawerOpen]);
  // What the drawer covers takes no focus and no clicks while it is open.
  useEffect(() => {
    behind.current?.toggleAttribute("inert", drawerOpen);
  }, [drawerOpen]);
  const threadList = (
    <ThreadList
      threads={chat.threads}
      current={chat.threadId}
      onOpen={(id) => {
        setDrawer(false);
        void chat.openThread(id);
        focusComposer();
      }}
      onNew={
        transport.newThread
          ? () => {
              setDrawer(false);
              void chat.newThread();
              focusComposer();
            }
          : undefined
      }
    />
  );

  const toggle = listsThreads && compact && (
    <button
      ref={drawerToggle}
      type="button"
      className="igni-chat-bar-button"
      aria-label="Conversations"
      aria-expanded={drawerOpen}
      aria-controls={drawerOpen ? drawerId : undefined}
      onClick={() => setDrawer((open) => !open)}
    >
      <MenuIcon />
    </button>
  );

  return (
    <ChatFeaturesContext.Provider value={features}>
      <div
        ref={setRoot}
        className={className ? `igni-chat ${className}` : "igni-chat"}
        data-theme={theme}
        data-layout={compact ? "compact" : "full"}
        style={tokenStyle(tokens)}
        onKeyDown={onRootKey}
      >
        {listsThreads && !compact && <nav className="igni-chat-threads">{threadList}</nav>}
        <section className="igni-chat-main">
          {toggle && !hostBar && <div className="igni-chat-bar">{toggle}</div>}
          {toggle && hostBar && createPortal(toggle, hostBar)}
          <div ref={behind} className="igni-chat-behind">
            <ConversationList
              items={chat.state.items}
              running={chat.state.running}
              slots={slots}
              empty={homePage}
              thread={chat.threadId}
            />
            <Composer
              running={chat.state.running}
              onSend={start}
              onStop={() => void chat.stop()}
              onUpload={chat.upload}
              placeholder={placeholder}
              start={composerStart}
              end={composerEnd}
              footer={
                features.modeSwitch && transport.getMode ? (
                  <ModeSwitch
                    state={modes.state}
                    mode={mode}
                    allowedModes={allowedModes}
                    labels={labels}
                    onPick={modes.pick}
                    refusal={modes.refusal}
                    busy={modes.busy}
                  />
                ) : undefined
              }
            />
          </div>
          {drawerOpen && (
            <div className="igni-chat-drawer-layer">
              <div className="igni-chat-drawer-backdrop" aria-hidden="true" onClick={closeDrawer} />
              <nav ref={drawerRef} id={drawerId} className="igni-chat-drawer" aria-label="Conversations">
                <div className="igni-chat-drawer-head">
                  <span>Conversations</span>
                  <button type="button" className="igni-chat-bar-button" aria-label="Close conversations" onClick={closeDrawer}>
                    <CloseIcon />
                  </button>
                </div>
                {threadList}
              </nav>
            </div>
          )}
        </section>
      </div>
    </ChatFeaturesContext.Provider>
  );
}
