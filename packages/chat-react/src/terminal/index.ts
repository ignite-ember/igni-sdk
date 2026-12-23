"use client";
// @ignite-ember/chat-react/terminal: the chat's shells on igni's side, as a
// real terminal in a host's own app, over a transport the host's backend
// implements. Needs @xterm/xterm and its fit and web-links addons.

export { Terminal, type TerminalFeatures, type TerminalProps } from "./Terminal.js";
export { TERMINAL_LABELS, type TerminalLabels } from "./labels.js";
export type { AttachedTerminal, TerminalInfo, TerminalTransport } from "./transport.js";
export type { WorkspaceAccess, WorkspaceEvent, WorkspaceTransport } from "../screens/workspace.js";
