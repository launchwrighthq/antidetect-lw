import { describe, expect, it } from "vitest";
import type { FrameEvent } from "@antidetect/contracts";
import { REGISTER_LATENCY_MS } from "../src/formFixture.ts";
import { clickRef, launchedOn } from "./support/engine.ts";

// Load state, navigation waits and main-frame events of browser-client spec
// 2.6 (D6), and the timeout code (D11).
const FORM_URL = "https://example.com/form";

function mainKinds(events: FrameEvent[]): string[] {
  return events.filter((event) => event.isMainFrame).map((event) => event.kind);
}

describe("navigate and load state", () => {
  it("starts at about:blank with no navigation", () => {
    const engine = launchedOn("");
    expect(engine.readLoadState()).toEqual({ navigationCount: 0, url: "about:blank", phase: "load", idle: true });
  });

  it("counts committed navigations and keeps the HTTP status", () => {
    const engine = launchedOn("");
    expect(engine.navigate({ url: "https://example.com/" })).toEqual({ url: "https://example.com/", status: 200 });
    expect(engine.navigate({ url: "https://example.com/status/404" })).toEqual({ url: "https://example.com/status/404", status: 404 });
    expect(engine.readLoadState()).toEqual({ navigationCount: 2, url: "https://example.com/status/404", phase: "load", idle: true, status: 404 });
  });

  it("gives no status for a URL that is not http", () => {
    const engine = launchedOn("");
    expect(engine.navigate({ url: "about:blank" })).toEqual({ url: "about:blank" });
    expect(engine.readLoadState().navigationCount).toBe(1);
  });

  it("fails a net error with navigation_failed naming ERR_*, and the error page does not count", () => {
    const engine = launchedOn("https://example.com/");
    expect(() => engine.navigate({ url: "https://nowhere.invalid/" })).toThrowError(
      expect.objectContaining({ code: "navigation_failed", message: expect.stringContaining("ERR_NAME_NOT_RESOLVED") }),
    );
    expect(engine.readLoadState()).toMatchObject({ navigationCount: 1, url: "https://nowhere.invalid/", lastNetError: "ERR_NAME_NOT_RESOLVED" });
    const failed = engine.readFrameEvents({}).events.at(-1);
    expect(failed).toMatchObject({ kind: "failed", frameId: "f1", isMainFrame: true, netError: "ERR_NAME_NOT_RESOLVED" });
  });

  it("records the main-frame events of a navigation in order", () => {
    const engine = launchedOn("");
    engine.navigate({ url: "https://example.com/redirect" });
    const { events, cursor, truncated } = engine.readFrameEvents({});
    expect(mainKinds(events)).toEqual(["navigationStarted", "redirected", "committed", "domContentLoaded", "load"]);
    expect(events.find((event) => event.kind === "committed")).toMatchObject({ url: "https://example.com/landing", httpStatus: 200 });
    expect(cursor).toBe(events.at(-1)?.seq);
    expect(truncated).toBe(false);
    expect(events.every((event) => event.timestamp > 0)).toBe(true);
  });
});

describe("waitForLoadState", () => {
  it("returns at once for a reached state", async () => {
    const engine = launchedOn(FORM_URL);
    await expect(engine.waitForLoadState({ state: "domcontentloaded", timeoutMs: 10 })).resolves.toMatchObject({ navigationCount: 1 });
  });

  it("waits for the navigation a link click starts", async () => {
    const engine = launchedOn(FORM_URL);
    const waiting = engine.waitForLoadState({ state: "load", minNavigationCount: 2, timeoutMs: 1000 });
    clickRef(engine, "e14");
    await expect(waiting).resolves.toMatchObject({ navigationCount: 2, url: "https://example.com/done", phase: "load" });
  });

  it("refuses a wait with no timeout", () => {
    const engine = launchedOn(FORM_URL);
    expect(() => engine.waitForLoadState({ state: "load", timeoutMs: Number.NaN })).toThrowError(expect.objectContaining({ code: "invalid_argument" }));
  });

  it("fails with timeout naming the wait", async () => {
    const engine = launchedOn(FORM_URL);
    await expect(engine.waitForLoadState({ state: "load", minNavigationCount: 5, timeoutMs: 30 })).rejects.toMatchObject({
      code: "timeout",
      message: expect.stringContaining("waitForLoadState load after navigation 5"),
    });
  });

  it("fails with navigation_failed when the main frame fails during the wait", async () => {
    const engine = launchedOn(FORM_URL);
    const waiting = engine.waitForLoadState({ state: "load", minNavigationCount: 2, timeoutMs: 1000 });
    expect(() => engine.navigate({ url: "https://down.invalid/" })).toThrowError();
    await expect(waiting).rejects.toMatchObject({ code: "navigation_failed" });
  });

  it("waits for networkidle until the pending request ends", async () => {
    const engine = launchedOn(FORM_URL);
    clickRef(engine, "e11");
    expect(engine.readLoadState().idle).toBe(false);
    const started = Date.now();
    await expect(engine.waitForLoadState({ state: "networkidle", timeoutMs: 1000 })).resolves.toMatchObject({ idle: true });
    expect(Date.now() - started).toBeGreaterThanOrEqual(REGISTER_LATENCY_MS - 5);
  });

  it("a navigation aborts the pending requests of the old document", async () => {
    const engine = launchedOn(FORM_URL);
    engine.startNetworkCapture({});
    clickRef(engine, "e11");
    engine.navigate({ url: "https://example.com/" });
    const register = engine.readCapturedRequests({}).requests.find((request) => request.url.endsWith("/api/register"));
    expect(register).toMatchObject({ state: "failed", netError: "ERR_ABORTED" });
    expect(engine.readLoadState().idle).toBe(true);
  });
});
