/**
 * The host's object-model version against the one this package was
 * generated from, under igni's compatibility floor (EXTENSIBILITY §8):
 * a minor adds members, a major changes or removes them.
 */

import { SCHEMA_VERSION } from "./hostModel.generated.js";

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.+-]*)?$/;

/** `[major, minor]` of a semver string, or null when it is not one. */
function majorMinor(version: string): [number, number] | null {
  const match = SEMVER.exec(version);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

/**
 * The host speaks another major version of the object model than this
 * package was generated from, so a member's name may not mean the same
 * to both. `connect()` rejects with it; the message says which side to
 * upgrade.
 */
export class SchemaMismatchError extends Error {
  /**
   * The mismatch, with both versions.
   *
   * @param hostVersion — the schema version the host said it speaks.
   * @param sdkVersion — the schema version this package was generated from.
   */
  constructor(
    /** The schema version the host said it speaks. */
    readonly hostVersion: string,
    /** The schema version this package was generated from. */
    readonly sdkVersion: string,
  ) {
    const hostMajor = Number(hostVersion.split(".")[0]);
    const sdkMajor = Number(sdkVersion.split(".")[0]);
    const upgrade =
      hostMajor > sdkMajor
        ? `upgrade @ignite-ember/extension-bridge to a release generated from host schema ${hostMajor}.x`
        : `upgrade igni to a release whose host schema is ${sdkMajor}.x, or use an ` +
          `@ignite-ember/extension-bridge generated from host schema ${hostMajor}.x`;
    super(
      `igni bridge: igni's host object model is version ${hostVersion} and this ` +
        `bridge was generated from ${sdkVersion}: a different major version changes ` +
        `or removes members, so they cannot work together — ${upgrade}`,
    );
    this.name = "SchemaMismatchError";
  }
}

/**
 * What the host's `hello` said about its schema, held against this
 * package's. A different major throws; an older minor warns, and a
 * `not_found` from the host then names the version a member needs; a
 * newer minor is a debug line; none, or one that is not semver, is not
 * checked.
 */
export class SchemaCheck {
  /**
   * @param host — the version the host said; undefined or empty when it said none.
   * @param sdk — the version this package was generated from.
   */
  constructor(
    readonly host: string | undefined,
    readonly sdk: string = SCHEMA_VERSION,
  ) {}

  /** The same major and an older minor: members this package offers may not exist there. */
  get hostIsOlder(): boolean {
    const host = majorMinor(this.host ?? "");
    const sdk = majorMinor(this.sdk);
    return host !== null && sdk !== null && host[0] === sdk[0] && host[1] < sdk[1];
  }

  /** Throw {@link SchemaMismatchError} for a different major; log the other differences. */
  verify(): void {
    if (!this.host) return;
    const host = majorMinor(this.host);
    const sdk = majorMinor(this.sdk);
    if (host === null || sdk === null) {
      console.warn(
        `igni bridge: the host's schema version ${JSON.stringify(this.host)} is not semver; it is not checked`,
      );
      return;
    }
    if (host[0] !== sdk[0]) throw new SchemaMismatchError(this.host, this.sdk);
    if (this.hostIsOlder) console.warn(`igni bridge: ${this.missingMemberNote()}`);
    else if (host[1] > sdk[1])
      console.debug(
        `igni bridge: the host's schema ${this.host} is newer than the ${this.sdk} this ` +
          "bridge was generated from; its new members are not reachable through bridge.host",
      );
  }

  /** Why a member this package offers may be missing from an older host, and what fixes it. */
  missingMemberNote(): string {
    const [major, minor] = majorMinor(this.sdk) ?? [0, 0];
    return (
      `this igni's host schema is ${this.host}, older than the ${this.sdk} the bridge ` +
      `was generated from, so a member added after ${this.host} is not there: it needs ` +
      `igni with host schema ${major}.${minor} or later`
    );
  }
}
