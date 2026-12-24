// A plain React app with igni's chat in it, and its files and terminal beside the
// chat where they are open: no igni shell, no iframe.

import { Chat } from "@ignite-ember/chat-react";
import "@ignite-ember/chat-react/chat.css";
import { Files } from "@ignite-ember/chat-react/files";
import "@ignite-ember/chat-react/screens.css";
import { Terminal, type WorkspaceAccess } from "@ignite-ember/chat-react/terminal";
import "@ignite-ember/chat-react/terminal.css";
import "highlight.js/styles/github-dark-dimmed.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { httpTransport } from "./httpTransport.js";

const { chat, files, terminal } = httpTransport("http://localhost:8787");

function App() {
  // Asked once, to leave out what is closed here. A screen that is shown follows changes by itself.
  const [open, setOpen] = useState<WorkspaceAccess>({ files: false, terminal: false });
  useEffect(() => void terminal.access!().then(setOpen, () => {}), []);
  const beside = open.files || open.terminal;
  return (
    <div style={{ height: "100vh", display: "grid", gridTemplateColumns: beside ? "1fr 1fr" : "1fr" }}>
      <Chat
        transport={chat}
        empty="Ask about this project"
        renderTool={{
          // The host's own drawing of a tool's result, by the tool's name.
          read_file: (call) => (
            <details>
              <summary>Read {call.args}</summary>
              <pre>{call.result}</pre>
            </details>
          ),
        }}
      />
      {beside && (
        <div style={{ minWidth: 0, height: "100vh", display: "grid", gridAutoRows: "minmax(0, 1fr)" }}>
          {open.files && <Files transport={files} />}
          {open.terminal && <Terminal transport={terminal} />}
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
