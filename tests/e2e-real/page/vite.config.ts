import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const sdk = fileURLToPath(new URL("../../..", import.meta.url));

export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: [
      { find: /^@ignite-ember\/chat-react\/(.*\.css)$/, replacement: `${sdk}packages/chat-react/$1` },
      { find: /^@ignite-ember\/chat-react\/(.+)$/, replacement: `${sdk}packages/chat-react/src/$1/index.ts` },
      { find: /^@ignite-ember\/chat-react$/, replacement: `${sdk}packages/chat-react/src/index.ts` },
    ],
  },
  server: { port: Number(process.env.PAGE_PORT ?? 5299), strictPort: true, fs: { allow: [sdk] } },
});
