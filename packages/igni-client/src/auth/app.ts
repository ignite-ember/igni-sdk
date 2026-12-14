// An app of an organisation, signing in as itself.

import { randomUUID, type JsonWebKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { ApprovalPolicies } from "./approvals.js";
import { clientCredentialsGrant, serviceTokenExchangeGrant, spaceExchangeGrant } from "./grants.js";
import { AppKey, type JwkSet } from "./keys.js";
import { KeepAwake } from "./keepAwake.js";
import { IgniServer } from "./server.js";
import { Spaces } from "./spaces.js";
import { TokenCache, type IssuedToken, type TokenSource } from "./tokens.js";

export interface AppOptions {
  server: string;
  keyFile?: string;
  keyPem?: string;
  /** A private JWK (RSA, or EC on P-256), as an object or its JSON. */
  keyJwk?: JsonWebKey | string;
  fetchImpl?: typeof fetch;
  clock?: () => number;
}

/**
 * An app of an organisation, signing in as itself (`client_credentials` + `private_key_jwt`).
 *
 * The key is RSA (signs RS256) or EC P-256 (signs ES256), as an unencrypted
 * PEM or a private JWK, given as exactly one of `keyFile`, `keyPem` or `keyJwk`.
 */
export class App implements TokenSource {
  static readonly RENEW_BEFORE = 60;
  static readonly ASSERTION_LIFETIME = 60;
  readonly appId: string;
  readonly clock: () => number;
  private readonly key: AppKey;
  private readonly server: IgniServer;
  private readonly tokens: TokenCache;
  private readonly serviceTokens: Map<string, TokenCache>;

  constructor(appId: string, opts: AppOptions) {
    if (!appId) {
      throw new Error("an app needs its app id");
    }
    const given = [opts.keyFile, opts.keyPem, opts.keyJwk].filter((k) => k !== undefined);
    if (given.length !== 1) {
      throw new Error("give the app's key as exactly one of keyFile, keyPem or keyJwk");
    }
    this.appId = appId;
    this.clock = opts.clock ?? (() => Date.now() / 1000);
    if (opts.keyJwk !== undefined) {
      this.key = AppKey.fromJwk(opts.keyJwk);
    } else if (opts.keyPem !== undefined) {
      this.key = AppKey.load(opts.keyPem);
    } else {
      this.key = AppKey.load(readFileSync(opts.keyFile as string, "utf-8"));
    }
    this.server = new IgniServer(opts.server, opts.fetchImpl);
    this.tokens = new TokenCache(() => this.clock(), () => App.RENEW_BEFORE);
    this.serviceTokens = new Map();
  }

  /** Seconds before a token runs out at which a space renews its own. */
  get renewBefore(): number {
    return App.RENEW_BEFORE;
  }

  /** Make a new RSA key for an app and write it to `path`, readable by its owner only. */
  static generateKey(path: string): string {
    return AppKey.generate(path);
  }

  /** What the app's assertions are signed with: `RS256` or `ES256`, as its key is. */
  get algorithm(): "RS256" | "ES256" {
    return this.key.algorithm;
  }

  /** The key's RFC 7638 thumbprint: what an admin compares, and the default `kid`. */
  thumbprint(): string {
    return this.key.thumbprint();
  }

  /** The public key as a JWK set: what an org admin registers for this app. */
  publicJwks(): JwkSet {
    return this.key.jwks();
  }

  /** The app's own token (`token_use=app`), renewed shortly before it runs out. */
  token(): Promise<string> {
    return this.tokens.get(() => this.signIn());
  }

  /** The app's token exchanged for the token of its space `spaceId` (`token_use=space`). */
  async exchange(spaceId: string): Promise<IssuedToken> {
    return this.server.grant(spaceExchangeGrant(await this.token(), spaceId), "the space's token");
  }

  /** The app's token exchanged for a service by audience, renewed shortly before expiry. */
  async tokenFor(audience: string): Promise<string> {
    if (!this.serviceTokens.has(audience)) {
      this.serviceTokens.set(audience, new TokenCache(() => this.clock(), () => App.RENEW_BEFORE));
    }
    const cache = this.serviceTokens.get(audience)!;
    return cache.get(() => this.exchangeForService(audience));
  }

  /** A call to igni server as this app, retried once with a fresh token on a 401. */
  async request(
    method: string,
    path: string,
    opts: { what: string; params?: Record<string, string | number>; json?: unknown },
  ): Promise<Response> {
    const response = await this.server.call(method, path, opts.what, {
      bearer: await this.token(),
      params: opts.params,
      json: opts.json,
    });
    if (response.status !== 401) {
      return response;
    }
    await this.tokens.forget();
    return this.server.call(method, path, opts.what, {
      bearer: await this.token(),
      params: opts.params,
      json: opts.json,
    });
  }

  /** How the tool calls in this app's VMs are approved: the policy its org admin sets. */
  get approvals(): ApprovalPolicies {
    return new ApprovalPolicies(this);
  }

  /** This app's spaces: its end users, each a producer with an igni of its own. */
  get spaces(): Spaces {
    return new Spaces(this);
  }

  /** This app's keep-awake windows: its own VM's, and those of its spaces. */
  get keepAwake(): KeepAwake {
    return new KeepAwake(this);
  }

  /** Grant a token from subject_token for audience (used by Space.tokenFor). */
  async _grantServiceToken(subjectToken: string, audience: string): Promise<IssuedToken> {
    return this.server.grant(
      serviceTokenExchangeGrant(subjectToken, audience),
      `a token for ${audience}`,
    );
  }

  private async signIn(): Promise<IssuedToken> {
    return this.server.grant(clientCredentialsGrant(await this.assertion()), "the app's token");
  }

  private async exchangeForService(audience: string): Promise<IssuedToken> {
    return this.server.grant(
      serviceTokenExchangeGrant(await this.token(), audience),
      `a token for ${audience}`,
    );
  }

  private async assertion(): Promise<string> {
    const now = Math.floor(this.clock());
    return this.key.sign({
      iss: this.appId,
      sub: this.appId,
      aud: await this.server.issuer(),
      iat: now,
      exp: now + App.ASSERTION_LIFETIME,
      jti: randomUUID().replace(/-/g, ""),
    });
  }
}
