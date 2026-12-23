import { createRoot } from "react-dom/client";

import { Chat, ChatLauncher } from "@ignite-ember/chat-react";
import { Files } from "@ignite-ember/chat-react/files";
import { Schedules } from "@ignite-ember/chat-react/schedules";
import { Workflows } from "@ignite-ember/chat-react/workflows";
import "@ignite-ember/chat-react/chat.css";
import "@ignite-ember/chat-react/screens.css";

import { transports } from "./transports";

const HOST = (import.meta as unknown as { env: Record<string, string> }).env.VITE_HOST ?? "http://localhost:8787";
const view = new URLSearchParams(location.search).get("view") ?? "chat";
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
          chat={{ transport: t.chat, allowedModes: [...allowedModes], suggestions: ["say hello"], theme: "light" }}
          tabs={[
            { id: "workflows", label: "Workflows", content: <Workflows transport={t.workflows} layout="compact" /> },
            { id: "schedules", label: "Schedules", content: <Schedules transport={t.schedules} workflows={["control-review"]} layout="compact" /> },
            { id: "files", label: "Files", content: <Files transport={t.files} layout="compact" /> },
          ]}
        />
      </div>
    );
  }
  if (view === "workflows") return <Workflows transport={t.workflows} />;
  if (view === "schedules") return <Schedules transport={t.schedules} workflows={["control-review"]} />;
  if (view === "files") return <Files transport={t.files} />;
  return (
    <div style={{ height: "100vh" }}>
      <Chat transport={t.chat} allowedModes={[...allowedModes]} theme="light" />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
