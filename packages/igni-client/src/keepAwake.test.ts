import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { App } from "./auth/app.js";
import { NotAllowed } from "./errors.js";
import { FakeIgni } from "./testing/fakeIgni.js";

let fake: FakeIgni;

function theApp() {
  const pem = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  const app = new App("app-1", { server: fake.httpUrl, keyPem: pem });
  fake.setApp(app.publicJwks().keys[0]);
  return app;
}

describe("KeepAwake", () => {
  beforeEach(async () => {
    fake = new FakeIgni();
    await fake.start();
  });
  afterEach(() => fake.close());

  it("holds this app's own VM awake", async () => {
    const held = await theApp().keepAwake.hold(1800);
    expect(held.producer).toEqual({ kind: "app", id: "app-1" });
    expect(held.seconds).toBe(1800);
    expect(new Date(held.keep_awake_until).getTime()).toBeGreaterThan(Date.now());
  });

  it("holds a space's VM awake, and answers the space's own id", async () => {
    const held = await theApp().keepAwake.holdSpace("u1", 600);
    expect(held.producer.kind).toBe("space");
    expect(held.producer.id).not.toBe("u1");
    expect(held.seconds).toBe(600);
  });

  it("reads the window, and there is none before one is held", async () => {
    const app = theApp();
    expect(await app.keepAwake.status()).toBeNull();
    await app.keepAwake.hold(1800);
    const held = await app.keepAwake.status();
    expect(held?.seconds).toBe(1800);
  });

  it("reads a space's window", async () => {
    const app = theApp();
    expect(await app.keepAwake.spaceStatus("u1")).toBeNull();
    await app.keepAwake.holdSpace("u1", 600);
    expect((await app.keepAwake.spaceStatus("u1"))?.seconds).toBe(600);
  });

  it("gives the window up", async () => {
    const app = theApp();
    await app.keepAwake.hold(1800);
    await app.keepAwake.release();
    expect(await app.keepAwake.status()).toBeNull();
  });

  it("gives a space's window up", async () => {
    const app = theApp();
    await app.keepAwake.holdSpace("u1", 600);
    await app.keepAwake.releaseSpace("u1");
    expect(await app.keepAwake.spaceStatus("u1")).toBeNull();
  });

  it("a refused window is NotAllowed", async () => {
    await expect(theApp().keepAwake.hold(0)).rejects.toThrow(NotAllowed);
  });
});
