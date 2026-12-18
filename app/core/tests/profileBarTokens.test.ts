// The activation token store of the profile bar (one-window spec 2.6, A7): one use, a life of 5 s,
// and the wait of a bar switch for a token that arrives just after the call.

import { describe, expect, it } from "vitest";
import {
  ACTIVATION_TOKEN_TTL_MS,
  checkedToken,
  createActivationTokens,
} from "../src/profileBar/activationTokens.ts";

describe("activation tokens", () => {
  it("gives a token once", () => {
    const tokens = createActivationTokens();
    expect(tokens.take()).toBeUndefined();
    tokens.put("one");
    tokens.put("two");
    expect(tokens.take()).toBe("two");
    expect(tokens.take()).toBeUndefined();
  });

  it("drops a token older than 5 s", () => {
    let now = 1_000;
    const tokens = createActivationTokens(() => now);
    tokens.put("fresh");
    now += ACTIVATION_TOKEN_TTL_MS;
    expect(tokens.take()).toBe("fresh");
    tokens.put("stale");
    now += ACTIVATION_TOKEN_TTL_MS + 1;
    expect(tokens.take()).toBeUndefined();
  });

  it("answers a wait at once for a fresh token, at the next put, or at the deadline", async () => {
    const tokens = createActivationTokens();
    tokens.put("held");
    let started = Date.now();
    await tokens.waitFor(5_000);
    expect(Date.now() - started).toBeLessThan(100);
    expect(tokens.take()).toBe("held");

    started = Date.now();
    const waiting = tokens.waitFor(5_000);
    setTimeout(() => tokens.put("late"), 30);
    await waiting;
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(tokens.take()).toBe("late");

    started = Date.now();
    await tokens.waitFor(60);
    expect(Date.now() - started).toBeGreaterThanOrEqual(55);
    expect(tokens.take()).toBeUndefined();
  });

  it("accepts a string of 1 to 256 characters only", () => {
    expect(checkedToken("x".repeat(256))).toBe("x".repeat(256));
    for (const token of ["", "x".repeat(257), 1, null, undefined, { token: "x" }]) {
      expect(() => checkedToken(token)).toThrowError(expect.objectContaining({ code: "invalid_token" }));
    }
  });
});
