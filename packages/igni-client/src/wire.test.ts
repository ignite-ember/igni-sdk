import { afterEach, describe, expect, it } from "vitest";

import { TRACED_MESSAGES, TraceContext, toWire } from "./wire.js";

const TRACE = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

afterEach(() => TraceContext.use(null));

describe("the caller's trace on the wire", () => {
  it("is not added without a provider", () => {
    expect(JSON.parse(toWire({ type: "command", id: "1", text: "/help" }))).toEqual({
      type: "command",
      id: "1",
      text: "/help",
    });
  });

  it("rides on each message igni continues a trace from, and on no other", () => {
    TraceContext.use(() => TRACE);
    for (const type of TRACED_MESSAGES) {
      expect(JSON.parse(toWire({ type, id: "1" })).traceparent).toBe(TRACE);
    }
    expect(JSON.parse(toWire({ type: "typing", text: "x" }))).not.toHaveProperty("traceparent");
  });

  it("keeps one given explicitly, and survives a provider that throws", () => {
    TraceContext.use(() => TRACE);
    expect(JSON.parse(toWire({ type: "command", traceparent: "00-a-b-01" })).traceparent).toBe("00-a-b-01");
    TraceContext.use(() => {
      throw new Error("no context");
    });
    expect(JSON.parse(toWire({ type: "command" }))).not.toHaveProperty("traceparent");
  });
});
