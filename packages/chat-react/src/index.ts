"use client";
// @ignite-ember/chat-react: igni's chat window for a host's own React app.
//
// A copy of the chat part of igni's app, drawn from igni's wire events that
// the host's backend relays (`ChatTransport`; `relay` in
// `@ignite-ember/igni-client` is that backend's half). No igni shell, no
// iframe, no browser connection to igni. Visualize cards are in
// `@ignite-ember/chat-react/visualize` (React 19).

// The styled default, and its parts
export { COMPACT_BELOW, Chat, ChatBarContext, type ChatHomeContext, type ChatLayout, type ChatProps } from "./Chat.js";
export {
  CHAT_TAB,
  ChatLauncher,
  type ChatLauncherPosition,
  type ChatLauncherProps,
  type ChatLauncherTab,
} from "./ChatLauncher.js";
export {
  ALL_FEATURES,
  ChatFeaturesContext,
  chatFeatures,
  useChatFeatures,
  type ChatFeatures,
} from "./features.js";
export { TOKEN_PROPERTIES, tokenStyle, type ChatTokens } from "./tokens.js";
export { ScreenTabs, type ScreenTab, type ScreenTabsProps } from "./screens/ScreenTabs.js";
export {
  SCREEN_COMPACT_BELOW,
  ScreenActionsContext,
  ScreenFrame,
  ScreenNestedContext,
  isCompact,
  useElementWidth,
  type PerLayout,
  type ScreenFrameProps,
  type ScreenLayout,
  type ScreenLook,
  type ScreenNested,
} from "./screens/ScreenFrame.js";
export { FolderIcon, ScheduleIcon, TerminalIcon, WorkflowIcon } from "./Icons.js";
export {
  CURRENT_NAMES,
  FALLBACK_ZONES,
  TimeZonePicker,
  browserZone,
  filterZones,
  timeZones,
  zoneOffset,
  type TimeZonePickerProps,
} from "./screens/TimeZonePicker.js";
export { SecretsPicker, secretsModeOf, type SecretsPickerProps } from "./screens/SecretsPicker.js";
export { ConversationList, type ConversationListProps } from "./ConversationList.js";
export { Composer, type ComposerProps } from "./Composer.js";
export { ThreadList, type ThreadListProps } from "./ThreadList.js";
export { ChatItemView, type ChatSlots, type ToolRenderer } from "./ChatItemView.js";

// Rows
export { AssistantMessage, type InterruptedHandlers } from "./items/AssistantMessage.js";
export { UserMessage } from "./items/UserMessage.js";
export { ThinkingBlock } from "./items/ThinkingBlock.js";
export { ToolCard, ToolCardView } from "./items/ToolCardView.js";
export { ApprovalCard, type ApprovalCardProps } from "./items/ApprovalCard.js";
export { ModeSwitch, type ModeSwitchProps } from "./ModeSwitch.js";
export {
  DEFAULT_MODES,
  MODE_OPTIONS,
  lockedOut,
  lockedText,
  modeLabel,
  offered,
  pickable,
  refusedText,
  type ModeLabels,
  type ModeOption,
  type ModeState,
  type PermissionMode,
  type PickableMode,
} from "./modes.js";
export { useMode, type ModeController, type ModeOptions } from "./useMode.js";
export { ApprovalEdit, changedKeys, kindOf, parseDraft, type ApprovalEditProps } from "./items/ApprovalEdit.js";
export { HitlArgsView } from "./items/HitlArgsView.js";
export { InterruptedBanner, type InterruptedActions } from "./items/InterruptedBanner.js";
export { PlanCard } from "./items/PlanCard.js";
export { ErrorLine, InfoLine } from "./items/SimpleItems.js";
export { ChatMarkdown } from "./markdown/ChatMarkdown.js";
export { PlainMarkdown } from "./markdown/PlainMarkdown.js";
export { CodeBlock } from "./markdown/CodeBlock.js";

// Headless
export { useChat, type ChatController, type Fold, type UseChatOptions } from "./useChat.js";
export type { ChatTransport, Unsubscribe } from "./transport.js";
export {
  EMPTY,
  answered,
  fromHistory,
  interrupted,
  reduce,
  sent,
  toolOutputForDisplay,
  type ChatState,
} from "./reducer.js";
export type * from "./events.js";
export type * from "./model.js";
export { PlanTaskList, type PlanTask } from "./planTasks.js";
