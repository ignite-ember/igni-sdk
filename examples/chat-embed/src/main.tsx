// A plain React app with igni's chat in it: no igni shell, no iframe.

import { Chat } from "@ignite-ember/chat-react";
import "@ignite-ember/chat-react/chat.css";
import "highlight.js/styles/github-dark-dimmed.css";
import { createRoot } from "react-dom/client";

import { httpTransport } from "./httpTransport.js";

const transport = httpTransport("http://localhost:8787");

function App() {
  return (
    <div style={{ height: "100vh" }}>
      <Chat
        transport={transport}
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
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
