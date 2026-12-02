// An app's key: made, loaded, published as a JWK set, and signing assertions.
//
// igni server takes an app's assertion signed with RS256 under an RSA key or
// ES256 under an EC P-256 key, the algorithm chosen by the key it registered.
// The key is read from an unencrypted PEM or a private JWK, and its algorithm
// follows from it. The private key is read with Node's crypto; nothing here
// touches the browser.

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  createSign,
  generateKeyPairSync,
  type JsonWebKey,
  type KeyObject,
} from "node:crypto";
import { chmodSync, writeFileSync } from "node:fs";

/** The algorithm an RSA key signs with; 0.1.0's name for the only one. */
export const ALGORITHM = "RS256";
/** The algorithm an EC P-256 key signs with. */
export const EC_ALGORITHM = "ES256";

const UNSUPPORTED =
  "an app's key must be an RSA or EC P-256 private key, as an unencrypted PEM or a private JWK";

/** One public RSA signing key, as RFC 7517 writes it. */
export interface RsaJwk {
  kty: "RSA";
  use: "sig";
  alg: "RS256";
  kid: string;
  n: string;
  e: string;
}

/** One public EC P-256 signing key, as RFC 7517 writes it. */
export interface EcJwk {
  kty: "EC";
  use: "sig";
  alg: "ES256";
  kid: string;
  crv: "P-256";
  x: string;
  y: string;
}

/** One public signing key: RSA or EC P-256. */
export type Jwk = RsaJwk | EcJwk;

export interface JwkSet {
  keys: Jwk[];
}

/** The claims of a `private_key_jwt` client assertion (RFC 7523). */
export interface ClientAssertion {
  iss: string;
  sub: string;
  aud: string;
  iat: number;
  exp: number;
  jti: string;
}

function base64url(data: Buffer | string): string {
  return Buffer.from(data).toString("base64url");
}

function offCurve(curve: unknown): Error {
  return new Error(`an app's EC key must be on P-256 (ES256); this one is on ${String(curve)}`);
}

/** An app's private key: RSA (RS256) or EC P-256 (ES256). */
export class AppKey {
  private constructor(
    private readonly key: KeyObject,
    private readonly ownKid?: string,
  ) {}

  private static of(key: KeyObject, kid?: string): AppKey {
    if (key.type !== "private") {
      throw new Error(UNSUPPORTED);
    }
    if (key.asymmetricKeyType === "ec") {
      const curve = key.asymmetricKeyDetails?.namedCurve;
      if (curve !== "prime256v1") {
        throw offCurve(curve);
      }
    } else if (key.asymmetricKeyType !== "rsa") {
      throw new Error(UNSUPPORTED);
    }
    return new AppKey(key, kid || undefined);
  }

  /** The key in `text`: a private JWK when it is JSON, a PEM otherwise. */
  static load(text: string): AppKey {
    return text.trimStart().startsWith("{") ? AppKey.fromJwk(text) : AppKey.fromPem(text);
  }

  /** The key in an unencrypted PEM: RSA, or EC on P-256. */
  static fromPem(pem: string): AppKey {
    let key: KeyObject;
    try {
      key = createPrivateKey(pem);
    } catch {
      throw new Error(UNSUPPORTED);
    }
    return AppKey.of(key);
  }

  /** The key in a private JWK: RSA, or EC on P-256; its own `kid` is kept. */
  static fromJwk(jwk: JsonWebKey | string): AppKey {
    let members: JsonWebKey;
    try {
      members = typeof jwk === "string" ? (JSON.parse(jwk) as JsonWebKey) : jwk;
    } catch {
      throw new Error(UNSUPPORTED);
    }
    if (members.kty === "EC" && members.crv !== "P-256") {
      throw offCurve(members.crv);
    }
    if (members.kty !== "RSA" && members.kty !== "EC") {
      throw new Error(UNSUPPORTED);
    }
    if (members.d === undefined) {
      throw new Error("this JWK is a public key; an app signs with its private key (d)");
    }
    let key: KeyObject;
    try {
      key = createPrivateKey({ key: members, format: "jwk" });
    } catch {
      throw new Error(UNSUPPORTED);
    }
    return AppKey.of(key, typeof members.kid === "string" ? members.kid : undefined);
  }

  /** Make a new RSA key and write it to `path`, readable by its owner only. */
  static generate(path: string): string {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    writeFileSync(path, pem, { mode: 0o600 });
    chmodSync(path, 0o600);
    return path;
  }

  /** What the key signs with: `RS256` for RSA, `ES256` for EC P-256. */
  get algorithm(): "RS256" | "ES256" {
    return this.key.asymmetricKeyType === "ec" ? EC_ALGORITHM : ALGORITHM;
  }

  /** The `kid` an assertion names: the JWK's own when it had one, else the thumbprint. */
  get kid(): string {
    return this.ownKid ?? this.thumbprint();
  }

  private publicMembers(): Record<string, string> {
    const jwk = createPublicKey(this.key).export({ format: "jwk" }) as Record<string, string>;
    if (this.key.asymmetricKeyType === "ec") {
      return { crv: "P-256", kty: "EC", x: jwk.x, y: jwk.y };
    }
    return { e: jwk.e, kty: "RSA", n: jwk.n };
  }

  /** The key's RFC 7638 thumbprint: what an admin compares, and the default `kid`. */
  thumbprint(): string {
    // The required members, already in lexicographic order, without whitespace.
    const canonical = JSON.stringify(this.publicMembers());
    return base64url(createHash("sha256").update(canonical).digest());
  }

  /** The public half, as a JWK set: what an org admin registers for this app. */
  jwks(): JwkSet {
    const m = this.publicMembers();
    const kid = this.kid;
    if (m.kty === "EC") {
      return { keys: [{ kty: "EC", use: "sig", alg: EC_ALGORITHM, kid, crv: "P-256", x: m.x, y: m.y }] };
    }
    return { keys: [{ kty: "RSA", use: "sig", alg: ALGORITHM, kid, n: m.n, e: m.e }] };
  }

  /** The assertion as a compact JWT, signed with the key's own algorithm. */
  sign(assertion: ClientAssertion): string {
    const header = base64url(JSON.stringify({ alg: this.algorithm, typ: "JWT", kid: this.kid }));
    const payload = base64url(JSON.stringify(assertion));
    const signingInput = `${header}.${payload}`;
    // A JWS carries ES256 as raw r || s (RFC 7518 §3.4), not DER.
    const signature =
      this.algorithm === EC_ALGORITHM
        ? createSign("SHA256").update(signingInput).sign({ key: this.key, dsaEncoding: "ieee-p1363" })
        : createSign("RSA-SHA256").update(signingInput).sign(this.key);
    return `${signingInput}.${base64url(signature)}`;
  }
}
