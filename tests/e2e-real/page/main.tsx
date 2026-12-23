import { createRoot } from "react-dom/client";

import { Chat, ChatLauncher } from "@ignite-ember/chat-react";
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
            { id: "workflows", label: "Workflows", content: <Workflows transport={t.workflows} layout="compact" /> },
            { id: "schedules", label: "Schedules", content: <Schedules transport={t.schedules} workflows={["control-review"]} layout="compact" /> },
            { id: "files", label: "Files", content: <Files transport={t.files} layout="compact" /> },
            { id: "terminal", label: "Terminal", content: <Terminal transport={t.terminal} layout="compact" /> },
          ]}
        />
      </div>
    );
  }
  if (view === "workflows") return <Workflows transport={t.workflows} />;
  if (view === "schedules") return <Schedules transport={t.schedules} workflows={["control-review"]} />;
  if (view === "files") return <Files transport={t.files} theme={theme} />;
  if (view === "terminal") return <Terminal transport={t.terminal} theme={theme} />;
  if (view === "beside") {
    // The chat with its terminal and files beside it: one session, one stream.
    return (
      <div style={{ height: "100vh", display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.2fr)" }}>
        <Chat transport={t.chat} allowedModes={[...allowedModes]} theme={theme} />
        <div style={{ display: "grid", gridTemplateRows: "minmax(0, 1fr) minmax(0, 1fr)", minHeight: 0 }}>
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
