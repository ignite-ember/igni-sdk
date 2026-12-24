import { createRoot } from "react-dom/client";

import { Chat, ChatLauncher, FolderIcon, ScheduleIcon, TerminalIcon, WorkflowIcon } from "@ignite-ember/chat-react";
import { Files } from "@ignite-ember/chat-react/files";
import { Schedules } from "@ignite-ember/chat-react/schedules";
import { Terminal } from "@ignite-ember/chat-react/terminal";
import { Workflows } from "@ignite-ember/chat-react/workflows";
import "@ignite-ember/chat-react/chat.css";
import "@ignite-ember/chat-react/screens.css";
import "@ignite-ember/chat-react/terminal.css";

import { transports } from "./transports";

const HOST = (import.meta as unknown as { env: Record<string, string> }).env.VITE_HOST ?? "http://localhost:8787";
const query = new URLSearchParams(location.search);
const view = query.get("view") ?? "chat";
const theme = query.get("theme") === "dark" ? "dark" : "light";
const t = transports(HOST);
const allowedModes = ["default", "dontAsk", "bypassPermissions"] as const;

function App() {
  if (view === "launcher") {
    return (
      <div style={{ height: "100%" }}>
        <h1 style={{ margin: 0, padding: 20 }}>Isora</h1>
        <ChatLauncher
          title="Isora assistant"
          subtitle="Powered by igni"
          defaultOpen
          chat={{ transport: t.chat, allowedModes: [...allowedModes], suggestions: ["say hello"], theme }}
          tabs={[
            { id: "workflows", label: "Workflows", icon: <WorkflowIcon />, content: <Workflows transport={t.workflows} /> },
            { id: "schedules", label: "Schedules", icon: <ScheduleIcon />, content: <Schedules transport={t.schedules} workflows={["control-review"]} /> },
            { id: "files", label: "Files", icon: <FolderIcon />, content: <Files transport={t.files} /> },
            { id: "terminal", label: "Terminal", icon: <TerminalIcon />, content: <Terminal transport={t.terminal} /> },
          ]}
        />
      </div>
    );
  }
  if (view === "workflows") return <Workflows transport={t.workflows} theme={theme} />;
  if (view === "schedules") return <Schedules transport={t.schedules} workflows={["control-review"]} theme={theme} />;
  if (view === "files") return <Files transport={t.files} theme={theme} />;
  if (view === "terminal") return <Terminal transport={t.terminal} theme={theme} />;
  if (view === "beside") {
    // The chat with its terminal and files beside it: one session, one stream.
    return (
      <div style={{ height: "100vh", display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.2fr)" }}>
        <Chat transport={t.chat} allowedModes={[...allowedModes]} theme={theme} />
        <div style={{ display: "grid", gridTemplateRows: "minmax(0, 1fr) minmax(0, 1fr)", minHeight: 0, borderLeft: `1px solid ${theme === "dark" ? "#3d3d3a" : "#e5e3dc"}` }}>
          <Files transport={t.files} theme={theme} />
          <Terminal transport={t.terminal} theme={theme} />
        </div>
      </div>
    );
  }
  return (
    <div style={{ height: "100vh" }}>
      <Chat transport={t.chat} allowedModes={[...allowedModes]} theme={theme} />
    </div>
  );
}

if (theme === "dark") document.documentElement.style.background = "#111";
createRoot(document.getElementById("root")!).render(<App />);
