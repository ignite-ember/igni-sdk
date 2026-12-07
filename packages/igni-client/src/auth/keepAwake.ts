// Holding a producer's VM awake: the keep-awake window an app asks igni server for.
//
// A Fleet VM sleeps when nothing needs it, and waking it takes seconds. An app
// that will need its own VM, or the VM of one of its spaces, again soon asks
// igni server to hold it awake: igni server keeps the deadline and passes it on
// the producer feed, and the node agent enforces it.
//
// The app's own VM is `PUT /v1/apps/{app_id}/keep-awake`; a space's is
// `PUT /v1/apps/{app_id}/spaces/{external_id}/keep-awake`. Asking again extends
// the window: the later deadline is the one kept. Reading it and giving it up
// are `GET` and `DELETE` on the same paths.

import { NotAllowed, Unavailable } from "../errors.js";
import type { App } from "./app.js";

/** The keep-awake window igni server holds: whose VM, and until when. */
export interface KeepAwakeWindow {
  /** Whose VM the window is for. */
  producer: { kind: "app" | "space"; id: string };
  /** When the VM stays awake until. */
  keep_awake_until: string;
  /** The window's length, in seconds. */
  seconds: number;
}

/** An app's keep-awake windows: its own VM's, and those of its spaces. */
export class KeepAwake {
  constructor(private readonly app: App) {}

  /** Hold this app's own VM awake for `seconds`; asking again extends the window. */
  async hold(seconds: number): Promise<KeepAwakeWindow> {
    const what = "holding a VM awake";
    const response = await this.app.request("PUT", this.path(), { what, json: { seconds } });
    return await parsed<KeepAwakeWindow>(response, what);
  }

  /** Hold the VM of the space `externalId` awake for `seconds`. */
  async holdSpace(externalId: string, seconds: number): Promise<KeepAwakeWindow> {
    const what = "holding a space's VM awake";
    const response = await this.app.request("PUT", this.path(externalId), { what, json: { seconds } });
    return await parsed<KeepAwakeWindow>(response, what);
  }

  /** The window this app's own VM holds now, or `null` when it holds none. */
  async status(): Promise<KeepAwakeWindow | null> {
    const what = "reading the keep-awake window";
    const response = await this.app.request("GET", this.path(), { what });
    if (response.status === 404) {
      return null;
    }
    return await parsed<KeepAwakeWindow>(response, what);
  }

  /** The window the space `externalId`'s VM holds now, or `null` when it holds none. */
  async spaceStatus(externalId: string): Promise<KeepAwakeWindow | null> {
    const what = "reading a space's keep-awake window";
    const response = await this.app.request("GET", this.path(externalId), { what });
    if (response.status === 404) {
      return null;
    }
    return await parsed<KeepAwakeWindow>(response, what);
  }

  /** Let this app's own VM sleep as soon as it is done. */
  async release(): Promise<void> {
    const what = "giving up the keep-awake window";
    const response = await this.app.request("DELETE", this.path(), { what });
    await checked(response, what);
  }

  /** Let the space `externalId`'s VM sleep as soon as it is done. */
  async releaseSpace(externalId: string): Promise<void> {
    const what = "giving up a space's keep-awake window";
    const response = await this.app.request("DELETE", this.path(externalId), { what });
    await checked(response, what);
  }

  private path(externalId?: string): string {
    const app = `/v1/apps/${encodeURIComponent(this.app.appId)}`;
    return externalId === undefined
      ? `${app}/keep-awake`
      : `${app}/spaces/${encodeURIComponent(externalId)}/keep-awake`;
  }
}

async function checked(response: Response, what: string): Promise<void> {
  if ([400, 403, 409, 422].includes(response.status)) {
    throw new NotAllowed(`igni server refused ${what}: ${await response.text()}`);
  }
  if (response.status >= 300) {
    throw new Unavailable(`igni server answered ${what} with ${response.status}`);
  }
}

async function parsed<T>(response: Response, what: string): Promise<T> {
  await checked(response, what);
  try {
    return (await response.json()) as T;
  } catch {
    throw new Unavailable(`igni server answered ${what} with something else`);
  }
}
