import { createPublicKey, createVerify, generateKeyPairSync, type JsonWebKey } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { App } from "./auth/app.js";
import { AppKey } from "./auth/keys.js";
import { ApiKey, Person } from "./auth/person.js";
import { AuthError } from "./errors.js";
import { IgniClient } from "./client.js";
import { Fleet } from "./targets.js";
import { FakeIgni } from "./testing/fakeIgni.js";

let fake: FakeIgni;

function pem(): string {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return privateKey.export({ type: "pkcs8", format: "pem" }).toString();
}

function newApp(keyPem: string, bearer?: string): App {
  const app = new App("app-1", { server: fake.httpUrl, keyPem });
  const jwk = app.publicJwks().keys[0];
  fake.setApp(jwk);
  void bearer;
  return app;
}

describe("auth sources", () => {
  beforeEach(async () => {
    fake = new FakeIgni();
    await fake.start();
  });
  afterEach(() => fake.close());

  it("Person holds an explicit token and refuses an empty one", async () => {
    expect(await new Person("the-token").token()).toBe("the-token");
    expect(() => new Person("  ")).toThrow(AuthError);
  });

  it("Person.fromCli reads the stored session", () => {
    const dir = mkdtempSync(join(tmpdir(), "igni-"));
    const file = join(dir, "credentials.json");
    writeFileSync(file, JSON.stringify({ access_token: "stored-token" }));
    expect(Person.fromCli(file)).toBeInstanceOf(Person);
  });

  it("ApiKey exchanges an igpak1. key for a short session", async () => {
    const key = new ApiKey("igpak1.secret", { server: fake.httpUrl });
    const token = await key.token();
    expect(token).toBe("tok-urn:igni:params:oauth:grant-type:api-key");
    expect(fake.tokenForms[0].grant_type).toBe("urn:igni:params:oauth:grant-type:api-key");
    expect(() => new ApiKey("nope", { server: fake.httpUrl })).toThrow(AuthError);
  });

  it("App signs a private_key_jwt the server accepts (no silent 401)", async () => {
    const app = newApp(pem());
    const token = await app.token();
    expect(token).toBe("tok-client_credentials");
    expect(fake.tokenForms[0].grant_type).toBe("client_credentials");
  });

  it("Space exchanges the app token for the space's", async () => {
    const app = newApp(pem());
    const space = app.spaces.space("sp-1");
    const token = await space.token();
    expect(token).toBe("tok-urn:ietf:params:oauth:grant-type:token-exchange");
  });

  it("App auth drives a Fleet connection", async () => {
    await fake.close();
    fake = new FakeIgni({ requireBearer: "tok-client_credentials" });
    await fake.start();
    const app = newApp(pem());
    const igni = await new IgniClient(new Fleet(fake.httpUrl, { auth: app })).connect();
    expect(igni.clientId).toBe("c-1");
    await igni.close();
  });

  it("Spaces declare, read, list and delete an app's spaces", async () => {
    const spaces = newApp(pem()).spaces;
    const declared = await spaces.declare("u1");
    expect(declared.spaceId).toBe("sp-u1");
    expect(declared.externalId).toBe("u1");
    expect((await spaces.get("u1"))?.spaceId).toBe("sp-u1");
    expect(await spaces.get("missing")).toBeNull();
    expect(await spaces.list()).toHaveLength(1);
    await expect(spaces.delete("u1")).resolves.toBeUndefined();
    expect(() => spaces.space("")).toThrow(/space id/);
    await expect(spaces.declare("a/b")).rejects.toThrow(/external id/);
  });
});

function ecKey(namedCurve = "P-256") {
  return generateKeyPairSync("ec", { namedCurve }).privateKey;
}

function registered(keyOpts: { keyPem?: string; keyJwk?: JsonWebKey | string }): App {
  const app = new App("app-1", { server: fake.httpUrl, ...keyOpts });
  fake.setApp(app.publicJwks().keys[0]);
  return app;
}

describe("an app with an EC P-256 key", () => {
  beforeEach(async () => {
    fake = new FakeIgni();
    await fake.start();
  });
  afterEach(() => fake.close());

  it("signs in with ES256 from a PEM", async () => {
    const pemText = ecKey().export({ type: "pkcs8", format: "pem" }).toString();
    const app = registered({ keyPem: pemText });
    expect(app.algorithm).toBe("ES256");
    expect(await app.token()).toBe("tok-client_credentials");
    const header = JSON.parse(
      Buffer.from(fake.tokenForms[0].client_assertion.split(".")[0], "base64url").toString(),
    );
    expect(header).toEqual({ alg: "ES256", typ: "JWT", kid: app.thumbprint() });
  });

  it("signs in with ES256 from a private JWK, keeping its kid", async () => {
    const jwk = { ...ecKey().export({ format: "jwk" }), kid: "k1" };
    const app = registered({ keyJwk: JSON.stringify(jwk) });
    expect(await app.token()).toBe("tok-client_credentials");
    expect(app.publicJwks().keys[0]).toMatchObject({ kty: "EC", alg: "ES256", crv: "P-256", kid: "k1" });
  });

  it("still signs in with RS256 from an RSA key", async () => {
    const app = registered({ keyPem: pem() });
    expect(app.algorithm).toBe("RS256");
    expect(await app.token()).toBe("tok-client_credentials");
  });

  it("writes the signature as raw r || s, 64 bytes, not DER", () => {
    const privateKey = ecKey();
    const key = AppKey.fromJwk(privateKey.export({ format: "jwk" }));
    const token = key.sign({ iss: "a", sub: "a", aud: "x", iat: 1, exp: 2, jti: "j" });
    const [head, payload, signature] = token.split(".");
    const raw = Buffer.from(signature, "base64url");
    expect(raw.length).toBe(64);
    const ok = createVerify("SHA256")
      .update(`${head}.${payload}`)
      .verify({ key: createPublicKey(privateKey), dsaEncoding: "ieee-p1363" }, raw);
    expect(ok).toBe(true);
  });

  it("thumbprints the key as RFC 7638 over crv, kty, x, y", () => {
    const privateKey = ecKey();
    const fromPem = AppKey.fromPem(privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    const jwk = fromPem.jwks().keys[0];
    expect(Object.keys(jwk)).toEqual(["kty", "use", "alg", "kid", "crv", "x", "y"]);
    expect(fromPem.thumbprint()).toBe(AppKey.fromJwk(privateKey.export({ format: "jwk" })).thumbprint());
  });

  it("refuses another curve, another kind of key and a public JWK, saying why", () => {
    const p384 = ecKey("P-384");
    expect(() => AppKey.fromPem(p384.export({ type: "pkcs8", format: "pem" }).toString())).toThrow(
      /must be on P-256 \(ES256\); this one is on secp384r1/,
    );
    expect(() => AppKey.fromJwk(p384.export({ format: "jwk" }))).toThrow(
      /must be on P-256 \(ES256\); this one is on P-384/,
    );
    const ed = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    expect(() => AppKey.fromPem(ed)).toThrow(/must be an RSA or EC P-256 private key/);
    expect(() => AppKey.fromJwk("{nope")).toThrow(/must be an RSA or EC P-256 private key/);
    const pub = createPublicKey(ecKey()).export({ format: "jwk" });
    expect(() => AppKey.fromJwk(pub)).toThrow(/this JWK is a public key/);
    expect(() => new App("app-1", { server: fake.httpUrl })).toThrow(/exactly one of keyFile, keyPem or keyJwk/);
  });

  it("App exchanges its token for a service by audience", async () => {
    const app = newApp(pem());
    const token = await app.tokenFor("https://artifacts.example.com");
    expect(token).toBe("tok-urn:ietf:params:oauth:grant-type:token-exchange");
    const form = fake.tokenForms[1];
    expect(form.grant_type).toBe("urn:ietf:params:oauth:grant-type:token-exchange");
    expect(form.audience).toBe("https://artifacts.example.com");
  });

  it("App caches service tokens per audience", async () => {
    const app = newApp(pem());
    const t1 = await app.tokenFor("https://artifacts.example.com");
    const t2 = await app.tokenFor("https://artifacts.example.com");
    const t3 = await app.tokenFor("https://codeindex.example.com");
    expect(t1).toBe(t2);
    expect(fake.tokenForms.filter((f) => f.audience)).toHaveLength(2);
    const audiences = fake.tokenForms.filter((f) => f.audience).map((f) => f.audience);
    expect(audiences).toContain("https://artifacts.example.com");
    expect(audiences).toContain("https://codeindex.example.com");
  });

  it("Person exchanges their session token for a service by audience", async () => {
    const person = new Person("session-token");
    const token = await person.tokenFor("https://artifacts.example.com", { server: fake.httpUrl });
    expect(token).toBe("tok-urn:ietf:params:oauth:grant-type:token-exchange");
    const form = fake.tokenForms.find((f) => f.audience);
    expect(form?.grant_type).toBe("urn:ietf:params:oauth:grant-type:token-exchange");
    expect(form?.audience).toBe("https://artifacts.example.com");
  });

  it("ApiKey exchanges its token for a service by audience", async () => {
    const key = new ApiKey("igpak1.secret", { server: fake.httpUrl });
    const token = await key.tokenFor("https://artifacts.example.com");
    expect(token).toBe("tok-urn:ietf:params:oauth:grant-type:token-exchange");
    const form = fake.tokenForms.find((f) => f.audience);
    expect(form?.grant_type).toBe("urn:ietf:params:oauth:grant-type:token-exchange");
    expect(form?.audience).toBe("https://artifacts.example.com");
  });

  it("Space exchanges its token for a service by audience", async () => {
    const app = newApp(pem());
    const space = app.spaces.space("sp-1");
    const token = await space.tokenFor("https://artifacts.example.com");
    expect(token).toBe("tok-urn:ietf:params:oauth:grant-type:token-exchange");
    const forms = fake.tokenForms.filter((f) => f.audience);
    expect(forms).toHaveLength(1);
    expect(forms[0].audience).toBe("https://artifacts.example.com");
  });
});
