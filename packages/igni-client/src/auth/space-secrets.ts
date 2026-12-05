// A space's secrets: named values its agents' shell commands get, set by the app.

import type { App } from "./app.js";
import { checked, parsed } from "./spaces.js";

/** What igni server accepts as a secret's name: an environment variable's. */
const NAME = /^[A-Z_][A-Z0-9_]{0,127}$/;

/** One secret a space holds, without its value: igni server never answers a value. */
export interface SecretName {
  name: string;
  updated_at?: string;
}

/**
 * The secrets of one space: set, list and delete them. The space's VM gets them as
 * environment variables in its agents' shell commands; deleting the space deletes them.
 */
export class SpaceSecrets {
  constructor(
    private readonly app: App,
    private readonly externalId: string,
  ) {}

  /** Set `name` to `value`, replacing what it held. */
  async set(name: string, value: string): Promise<void> {
    if (!value) {
      throw new Error("a secret's value is not empty");
    }
    const what = `setting the secret ${checkedName(name)}`;
    await checked(await this.app.request("PUT", this.path(name), { what, json: { value } }), what);
  }

  /** The names this space holds, never their values. */
  async list(): Promise<SecretName[]> {
    const what = "listing a space's secrets";
    const response = await this.app.request("GET", this.path(), { what });
    return (await parsed<{ secrets: SecretName[] }>(response, what)).secrets;
  }

  /** Delete `name`; nothing happens when the space does not hold it. */
  async delete(name: string): Promise<void> {
    const what = `deleting the secret ${checkedName(name)}`;
    const response = await this.app.request("DELETE", this.path(name), { what });
    if (response.status !== 404) {
      await checked(response, what);
    }
  }

  private path(name = ""): string {
    const base = `/v1/apps/${encodeURIComponent(this.app.appId)}/spaces/${encodeURIComponent(this.externalId)}/secrets`;
    return name ? `${base}/${name}` : base;
  }
}

function checkedName(name: string): string {
  if (!NAME.test(name)) {
    throw new Error("a secret's name is an environment variable's: A-Z, 0-9 and _, not starting with a digit");
  }
  return name;
}
