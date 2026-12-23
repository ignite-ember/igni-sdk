/**
 * xterm.js, loaded the first time a terminal is shown. It is an optional peer
 * dependency: an app that never shows a terminal neither installs nor ships it.
 */

import type { FitAddon } from "@xterm/addon-fit";
import type { WebLinksAddon } from "@xterm/addon-web-links";
import type { Terminal } from "@xterm/xterm";

/** The parts of xterm.js the terminal uses. */
export interface Xterm {
  Terminal: typeof Terminal;
  FitAddon: typeof FitAddon;
  WebLinksAddon: typeof WebLinksAddon;
}

let loading: Promise<Xterm> | null = null;

/** xterm.js, fetched once; a failed fetch is tried again by the next call. */
export function loadXterm(): Promise<Xterm> {
  loading ??= Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit"), import("@xterm/addon-web-links")]).then(
    ([core, fit, links]) => ({ Terminal: core.Terminal, FitAddon: fit.FitAddon, WebLinksAddon: links.WebLinksAddon }),
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}
