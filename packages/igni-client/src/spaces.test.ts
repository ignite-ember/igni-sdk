import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { App } from "./auth/app.js";
import { NotAllowed } from "./errors.js";
import { FakeIgni } from "./testing/fakeIgni.js";

let fake: FakeIgni;

function appSpaces() {
  const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const app = new App("app-1", { server: fake.httpUrl, keyPem: pem });
  const jwk = app.publicJwks().keys[0];
  fake.setApp(jwk);
  return app.spaces;
}

describe("Spaces", () => {
  beforeEach(async () => {
    fake = new FakeIgni();
    await fake.start();
  });
  afterEach(() => fake.close());

  it("declares, reads, lists and deletes", async () => {
    const spaces = appSpaces();
    const declared = await spaces.declare("u1");
    expect(declared.spaceId).toBe("sp-u1");
    expect(declared.externalId).toBe("u1");
    expect((await spaces.get("u1"))?.spaceId).toBe("sp-u1");
    expect(await spaces.get("missing")).toBeNull();
    expect((await spaces.list()).map((s) => s.space_id)).toEqual(["sp-1"]);
    await expect(spaces.delete("u1")).resolves.toBeUndefined();
    await expect(spaces.delete("missing")).resolves.toBeUndefined(); // a 404 on delete is fine
  });

  it("maps a refused space call to NotAllowed", async () => {
    const spaces = appSpaces();
    await expect(spaces.get("refused")).rejects.toBeInstanceOf(NotAllowed);
    await expect(spaces.declare("refused")).rejects.toBeInstanceOf(NotAllowed);
  });

  it("validates the external id", async () => {
    const spaces = appSpaces();
    await expect(spaces.declare("")).rejects.toThrow(/external id/);
    await expect(spaces.declare("a/b")).rejects.toThrow(/external id/);
    await expect(spaces.declare("x".repeat(201))).rejects.toThrow(/external id/);
    expect(() => spaces.space("")).toThrow(/space id/);
  });

  it("a Space with no record has an empty external id", () => {
    const space = appSpaces().space("sp-9");
    expect(space.spaceId).toBe("sp-9");
    expect(space.externalId).toBe("");
  });
});

describe("SpaceSecrets", () => {
  beforeEach(async () => {
    fake = new FakeIgni();
    await fake.start();
  });
  afterEach(() => fake.close());

  it("sets, lists names only, and deletes a space's secrets", async () => {
    const secrets = appSpaces().secrets("commit-1a2b");
    await secrets.set("QA_PASSWORD", "hunter2");
    await secrets.set("BASE_URL", "https://qa.example.test");
    expect(fake.spaceSecrets.get("commit-1a2b")?.get("QA_PASSWORD")).toBe("hunter2");
    const listed = await secrets.list();
    expect(listed.map((s) => s.name)).toEqual(["QA_PASSWORD", "BASE_URL"]);
    expect(listed.every((s) => !("value" in s))).toBe(true);
    await secrets.delete("QA_PASSWORD");
    await expect(secrets.delete("QA_PASSWORD")).resolves.toBeUndefined();
    expect([...(fake.spaceSecrets.get("commit-1a2b")?.keys() ?? [])]).toEqual(["BASE_URL"]);
  });

  it("maps igni server's refusal to NotAllowed", async () => {
    await expect(appSpaces().secrets("c").set("PATH", "/usr/local/bin")).rejects.toBeInstanceOf(NotAllowed);
  });

  it("refuses a name that is no variable, and an empty value, before asking", async () => {
    const secrets = appSpaces().secrets("c");
    for (const name of ["qa_user", "1ST", "QA-USER", "", "A".repeat(129)]) {
      await expect(secrets.set(name, "x")).rejects.toThrow(/environment variable/);
    }
    await expect(secrets.set("QA_USER", "")).rejects.toThrow(/not empty/);
    expect(fake.spaceSecrets.size).toBe(0);
    expect(() => appSpaces().secrets("a/b")).toThrow(/external id/);
  });
});

describe("ApprovalPolicies", () => {
  beforeEach(async () => {
    fake = new FakeIgni();
    await fake.start();
  });
  afterEach(() => fake.close());

  it("reads the policy the org admin set on the app", async () => {
    const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const app = new App("app-1", { server: fake.httpUrl, keyPem: pem });
    fake.setApp(app.publicJwks().keys[0]);
    fake.appApprovals = { approvals: "rules" };
    expect(await app.approvals.get()).toEqual({ approvals: "rules" });
  });
});
