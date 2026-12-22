/**
 * Which parts of the chat a host shows. Every part is on unless the host
 * turns it off; `<Chat features>` sets them for every part below it.
 */

import { createContext, useContext } from "react";

/** The parts of the chat a host can turn off. Each is on by default. */
export interface ChatFeatures {
  /** The thread list beside the conversation (shown only when the transport lists threads). */
  threads: boolean;
  /** The composer's attach button, even when the transport can upload. */
  attachments: boolean;
  /** The model's thinking, as collapsible blocks between the replies. */
  thinking: boolean;
  /** The default card of each tool call; a host's own `renderTool` drawing still shows. */
  toolCards: boolean;
  /** The copy button on code blocks. */
  copy: boolean;
  /** Retry on a reply whose run was cut off. */
  retry: boolean;
  /** Stop while a run is going (the button and Esc). */
  stop: boolean;
  /** Submitted plans, with their approve and dismiss. */
  plans: boolean;
  /** Syntax highlighting in code blocks. */
  highlight: boolean;
  /** The permission mode switcher under the composer (shown only when the transport reads modes). */
  modeSwitch: boolean;
}

/** Every part on: the chat as igni draws it. */
export const ALL_FEATURES: Readonly<ChatFeatures> = Object.freeze({
  threads: true,
  attachments: true,
  thinking: true,
  toolCards: true,
  copy: true,
  retry: true,
  stop: true,
  plans: true,
  highlight: true,
  modeSwitch: true,
});

/** `features` over every part on. */
export function chatFeatures(features?: Partial<ChatFeatures>): Readonly<ChatFeatures> {
  return features ? Object.freeze({ ...ALL_FEATURES, ...features }) : ALL_FEATURES;
}

/** The parts shown to the components below; every part on when no `<Chat>` set them. */
export const ChatFeaturesContext = createContext<Readonly<ChatFeatures>>(ALL_FEATURES);

/** The parts shown here: what the nearest `<Chat features>` says, or every part. */
export function useChatFeatures(): Readonly<ChatFeatures> {
  return useContext(ChatFeaturesContext);
}
