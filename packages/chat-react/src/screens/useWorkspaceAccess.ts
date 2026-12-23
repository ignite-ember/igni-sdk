"use client";
/** Whether igni opens a part of the workspace here, kept current while the screen is shown. */

import { useCallback, useEffect, useRef, useState } from "react";

import { messageOf } from "./parts.js";
import { readWorkspaceEvent, type WorkspaceAccess, type WorkspaceTransport } from "./workspace.js";

/** What a screen knows of its part of the workspace. */
export type WorkspacePart =
  | { state: "asking" }
  | { state: "open" }
  | { state: "closed" }
  | { state: "failed"; message: string };

/** Ask whether `part` is open, and again whenever igni says it changed or came back. */
export function useWorkspaceAccess(transport: WorkspaceTransport, part: keyof WorkspaceAccess): [WorkspacePart, () => void] {
  const [known, setKnown] = useState<WorkspacePart>(() => ({ state: transport.access ? "asking" : "open" }));
  const asked = useRef(0);

  const ask = useCallback(async () => {
    const turn = ++asked.current;
    if (!transport.access) return setKnown({ state: "open" });
    try {
      const access = await transport.access();
      if (turn === asked.current) setKnown({ state: access[part] === true ? "open" : "closed" });
    } catch (e) {
      // What was known stands: igni refuses what is not open whatever the screen shows.
      if (turn === asked.current) {
        setKnown((was) => (was.state === "open" || was.state === "closed" ? was : { state: "failed", message: messageOf(e) }));
      }
    }
  }, [transport, part]);

  useEffect(() => {
    setKnown({ state: transport.access ? "asking" : "open" });
    const stop = transport.subscribe?.((event) => {
      const signal = readWorkspaceEvent(event);
      const changed = signal?.kind === "push" && signal.channel === "workspace_access_changed";
      if (changed || (signal?.kind === "connection" && signal.connected)) void ask();
    });
    void ask();
    return () => {
      asked.current++;
      stop?.();
    };
  }, [transport, ask]);

  const retry = useCallback(() => {
    setKnown({ state: "asking" });
    void ask();
  }, [ask]);
  return [known, retry];
}
