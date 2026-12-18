import { describe, expect, it } from "vitest";
import { CAPTURE_LIMITS, RESPONSE_WAIT_EXPIRE_MS } from "@antidetect/contracts";
import { clickRef, decode, header, launchedOn } from "./support/engine.ts";

// Response waits of browser-client spec 2.3 (D3) and the timeout code (D11).
const FORM_URL = "https://example.com/form";

describe("response waits", () => {
  it("returns the response a click caused, with its body, after the response arrives", async () => {
    const engine = launchedOn(FORM_URL);
    clickRef(engine, "e7");
    const { waitId } = engine.armResponseWait({ url: "*/api/register", method: "post" });
    clickRef(engine, "e11");
    const outcome = await engine.responseWaitOutcome({ waitId, waitMs: 1000 });
    expect(outcome.request).toMatchObject({ method: "POST", url: "https://example.com/api/register", status: 200, state: "complete" });
    expect(header(outcome.request.rawResponseHeaders, "set-cookie")[0]).toMatch(/^session=session-anonymous; Path=\/; Secure; HttpOnly/);
    expect(JSON.parse(decode(outcome.body.dataBase64))).toEqual({ ok: true, user: { email: "", country: "ca" } });
    expect(outcome.body.truncated).toBe(false);
    expect(engine.getCookies({ urls: [FORM_URL] }).cookies.map((cookie) => cookie.name)).toContain("session");
  });

  it("works without a capture and clears the wait after the outcome", async () => {
    const engine = launchedOn(FORM_URL);
    const { waitId } = engine.armResponseWait({ url: "*/api/register" });
    clickRef(engine, "e11");
    expect((await engine.responseWaitOutcome({ waitId, waitMs: 1000 })).request.status).toBe(400);
    expect(() => engine.responseWaitOutcome({ waitId, waitMs: 0 })).toThrowError(expect.objectContaining({ code: "no_such_wait" }));
    expect(() => engine.readCapturedRequests({})).toThrowError(expect.objectContaining({ code: "capture_not_started" }));
  });

  it("skips a response whose status differs", async () => {
    const engine = launchedOn(FORM_URL);
    const { waitId } = engine.armResponseWait({ url: "*/api/register", status: 200 });
    clickRef(engine, "e11");
    await expect(engine.responseWaitOutcome({ waitId, waitMs: 60 })).rejects.toMatchObject({
      code: "timeout",
      message: expect.stringContaining("*/api/register"),
    });
  });

  it("matches only requests that start after the arm", async () => {
    const engine = launchedOn(FORM_URL);
    const early = engine.armResponseWait({ url: "*/api/config" });
    expect(() => engine.responseWaitOutcome({ waitId: early.waitId, waitMs: 0 })).toThrowError(expect.objectContaining({ code: "timeout" }));
    const late = engine.armResponseWait({ url: "*/api/config" });
    engine.navigate({ url: FORM_URL });
    const outcome = await engine.responseWaitOutcome({ waitId: late.waitId, waitMs: 0 });
    expect(JSON.parse(decode(outcome.body.dataBase64))).toEqual({ feature: "register", version: 3 });
  });

  it("matches a failed request when no status is given", async () => {
    const engine = launchedOn("");
    const { waitId } = engine.armResponseWait({ url: "https://tracker.invalid/*" });
    engine.navigate({ url: FORM_URL });
    const outcome = await engine.responseWaitOutcome({ waitId, waitMs: 0 });
    expect(outcome.request).toMatchObject({ state: "failed", netError: "ERR_NAME_NOT_RESOLVED" });
    expect(outcome.body).toEqual({ dataBase64: "", size: 0, truncated: false });
  });

  it("cuts the body at maxBodyBytes and clamps it to the maximum", async () => {
    const engine = launchedOn("");
    const small = engine.armResponseWait({ url: "*/api/big", maxBodyBytes: 10 });
    const huge = engine.armResponseWait({ url: "*/api/big", maxBodyBytes: 1 << 30 });
    engine.navigate({ url: "https://example.com/big" });
    expect((await engine.responseWaitOutcome({ waitId: small.waitId, waitMs: 0 })).body).toEqual({ dataBase64: Buffer.from("x".repeat(10)).toString("base64"), size: 10, truncated: true });
    expect((await engine.responseWaitOutcome({ waitId: huge.waitId, waitMs: 0 })).body.size).toBe(CAPTURE_LIMITS.responseBodyBytesMax);
  });

  it("names an unknown wait with no_such_wait", () => {
    const engine = launchedOn("");
    expect(() => engine.responseWaitOutcome({ waitId: "wait-404", waitMs: 10 })).toThrowError(expect.objectContaining({ code: "no_such_wait" }));
  });

  it("fails a waiting outcome when the engine closes", async () => {
    const engine = launchedOn(FORM_URL);
    const { waitId } = engine.armResponseWait({ url: "*/never" });
    const outcome = engine.responseWaitOutcome({ waitId, waitMs: 5000 });
    engine.close();
    await expect(outcome).rejects.toMatchObject({ code: "no_such_wait" });
  });

  it("answers no_such_wait to a second outcome call after a timeout", async () => {
    const engine = launchedOn(FORM_URL);
    const { waitId } = engine.armResponseWait({ url: "*/never" });
    await expect(engine.responseWaitOutcome({ waitId, waitMs: 20 })).rejects.toMatchObject({ code: "timeout" });
    expect(() => engine.responseWaitOutcome({ waitId, waitMs: 0 })).toThrowError(expect.objectContaining({ code: "no_such_wait" }));
  });

  it("drops a wait with no outcome call after expireMs, with its matched response", async () => {
    const engine = launchedOn(FORM_URL);
    const { waitId } = engine.armResponseWait({ url: "*/api/register", expireMs: 20 });
    clickRef(engine, "e11");
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(() => engine.responseWaitOutcome({ waitId, waitMs: 0 })).toThrowError(expect.objectContaining({ code: "no_such_wait" }));
  });

  it("keeps a wait past expireMs once an outcome call waits on it", async () => {
    const engine = launchedOn(FORM_URL);
    const { waitId } = engine.armResponseWait({ url: "*/api/register", expireMs: 20 });
    const outcome = engine.responseWaitOutcome({ waitId, waitMs: 1000 });
    await new Promise((resolve) => setTimeout(resolve, 60));
    clickRef(engine, "e11");
    expect((await outcome).request.status).toBe(400);
  });

  it("refuses an expireMs outside 1 to the maximum", () => {
    const engine = launchedOn(FORM_URL);
    for (const expireMs of [0, RESPONSE_WAIT_EXPIRE_MS.max + 1, 1.5]) {
      expect(() => engine.armResponseWait({ url: "*", expireMs })).toThrowError(expect.objectContaining({ code: "invalid_argument" }));
    }
  });
});
