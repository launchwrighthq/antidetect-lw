import { describe, expect, it } from "vitest";
import { CAPTURE_LIMITS, type CapturedRequest } from "@antidetect/contracts";
import { BIG_BODY_BYTES } from "../src/pageFixtures.ts";
import { REGISTER_LATENCY_MS } from "../src/formFixture.ts";
import { SeqRing } from "../src/seqRing.ts";
import { globMatches } from "../src/urlGlob.ts";
import { clickRef, decode, header, launchedOn, sleep } from "./support/engine.ts";

// Network capture of browser-client spec 2.2 (D1, D2) on the fake engine.
const FORM_URL = "https://example.com/form";

function byUrl(requests: CapturedRequest[], url: string): CapturedRequest {
  const found = requests.filter((request) => request.url === url).at(-1);
  if (!found) throw new Error(`no captured request for ${url}`);
  return found;
}

describe("capture lifecycle", () => {
  it("refuses stop, read and body before any start with capture_not_started", () => {
    const engine = launchedOn("");
    const code = expect.objectContaining({ code: "capture_not_started" });
    expect(() => engine.stopNetworkCapture()).toThrowError(code);
    expect(() => engine.readCapturedRequests({})).toThrowError(code);
    expect(() => engine.readResponseBody({ requestId: "req-1" })).toThrowError(code);
  });

  it("records nothing while stopped and clears the log on restart", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({});
    engine.navigate({ url: "https://example.com/" });
    engine.stopNetworkCapture();
    engine.navigate({ url: "https://example.com/two" });
    const stopped = engine.readCapturedRequests({});
    expect(stopped.capturing).toBe(false);
    expect(stopped.requests.map((request) => request.url)).toEqual(["https://example.com/"]);
    expect(engine.startNetworkCapture({}).startedAt).toBeGreaterThan(0);
    expect(engine.readCapturedRequests({}).requests).toEqual([]);
  });
});

describe("captured fields", () => {
  it("records the document with its headers, status, frame, source and body", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({});
    engine.navigate({ url: FORM_URL });
    const doc = byUrl(engine.readCapturedRequests({}).requests, FORM_URL);
    expect(doc).toMatchObject({ state: "complete", method: "GET", resourceType: "document", source: "navigation", frameId: "f1", status: 200, statusText: "OK", mimeType: "text/html", bodyState: "complete", fromCache: false });
    expect(doc.navigationId).toMatch(/^nav-/);
    expect(header(doc.requestHeaders, "user-agent")[0]).toContain("Chrome/141");
    expect(header(doc.requestHeaders, "sec-ch-ua")[0]).toContain('"Google Chrome";v="141"');
    expect(header(doc.rawRequestHeaders, "sec-fetch-mode")).toEqual(["navigate"]);
    expect(header(doc.rawRequestHeaders, "accept-encoding")).toHaveLength(1);
    expect(header(doc.responseHeaders, "set-cookie")).toEqual([]);
    expect(header(doc.rawResponseHeaders, "set-cookie")).toEqual([
      "sid=sid-example.com; Path=/; Secure; HttpOnly; SameSite=Lax",
      expect.stringMatching(/^prefs=theme=light; Domain=\.example\.com; Path=\/; Expires=.+; Secure; SameSite=None$/),
    ]);
    const body = engine.readResponseBody({ requestId: doc.requestId });
    expect(decode(body.dataBase64)).toContain('data-ref="e11"');
    expect(body).toMatchObject({ offset: 0, eof: true, bodyState: "complete" });
    expect(body.size).toBe(body.totalSize);
  });

  it("sends the stored cookies on the next request in the raw Cookie header", () => {
    const engine = launchedOn(FORM_URL);
    engine.startNetworkCapture({});
    engine.navigate({ url: "https://example.com/next" });
    const doc = byUrl(engine.readCapturedRequests({}).requests, "https://example.com/next");
    expect(header(doc.rawRequestHeaders, "cookie")).toEqual(["sid=sid-example.com; prefs=theme=light"]);
    expect(header(doc.requestHeaders, "cookie")).toEqual([]);
  });

  it("records subresources by source: document, dedicated worker, service worker, failed image", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({});
    engine.navigate({ url: FORM_URL });
    const { requests } = engine.readCapturedRequests({});
    expect(byUrl(requests, "https://example.com/api/config")).toMatchObject({ source: "document", frameId: "f1", resourceType: "fetch", status: 200 });
    expect(byUrl(requests, "https://example.com/api/worker-ping")).toMatchObject({ source: "dedicatedWorker", frameId: "f1" });
    const serviceWorker = byUrl(requests, "https://example.com/sw/sync");
    expect(serviceWorker.source).toBe("serviceWorker");
    expect(serviceWorker.frameId).toBeUndefined();
    const failed = byUrl(requests, "https://tracker.invalid/pixel.gif");
    expect(failed).toMatchObject({ state: "failed", netError: "ERR_NAME_NOT_RESOLVED", bodyState: "none" });
    expect(failed.status).toBeUndefined();
    const config = engine.readResponseBody({ requestId: byUrl(requests, "https://example.com/api/config").requestId });
    expect(JSON.parse(decode(config.dataBase64))).toEqual({ feature: "register", version: 3 });
  });

  it("re-sends a request with a new seq when its pending response arrives", async () => {
    const engine = launchedOn(FORM_URL);
    engine.startNetworkCapture({});
    clickRef(engine, "e11");
    const first = engine.readCapturedRequests({});
    const pending = byUrl(first.requests, "https://example.com/api/register");
    expect(pending).toMatchObject({ state: "pending", method: "POST", bodyState: "capturing" });
    expect(header(pending.requestHeaders, "x-requested-with")).toEqual(["XMLHttpRequest"]);
    expect(header(pending.rawRequestHeaders, "origin")).toEqual(["https://example.com"]);
    expect(pending.requestBody).toEqual([
      { type: "bytes", size: expect.any(Number), truncated: false, dataBase64: expect.any(String) },
    ]);
    const part = pending.requestBody?.[0];
    if (part?.type !== "bytes") throw new Error("expected a bytes part");
    expect(JSON.parse(decode(part.dataBase64))).toEqual({ email: "", country: "ca", agree: false });
    await sleep(REGISTER_LATENCY_MS + 30);
    const later = engine.readCapturedRequests({ since: first.cursor });
    const done = byUrl(later.requests, "https://example.com/api/register");
    expect(done.requestId).toBe(pending.requestId);
    expect(done.seq).toBeGreaterThan(pending.seq);
    expect(done).toMatchObject({ state: "complete", status: 400, bodyState: "complete" });
    expect(done.respondedAt).toBeGreaterThanOrEqual(done.startedAt);
  });

  it("follows a redirect to the final URL and keeps the hop", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({});
    expect(engine.navigate({ url: "https://example.com/redirect" })).toEqual({ url: "https://example.com/landing", status: 200 });
    const doc = byUrl(engine.readCapturedRequests({}).requests, "https://example.com/landing");
    expect(doc.redirects).toEqual([
      { url: "https://example.com/redirect", status: 302, responseHeaders: [{ name: "location", value: "https://example.com/landing" }] },
    ]);
  });

  it("records a request whose redirect URL alone matches the glob", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({ urls: ["*/redirect"] });
    engine.navigate({ url: "https://example.com/redirect" });
    expect(engine.readCapturedRequests({}).requests.map((request) => request.url)).toEqual(["https://example.com/landing"]);
  });
});

describe("capture options", () => {
  it("filters by url glob, resource type and source", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({ urls: ["*/api/*"], sources: ["document"] });
    engine.navigate({ url: FORM_URL });
    expect(engine.readCapturedRequests({}).requests.map((request) => request.url)).toEqual(["https://example.com/api/config"]);
    engine.startNetworkCapture({ resourceTypes: ["script"] });
    engine.navigate({ url: FORM_URL });
    expect(engine.readCapturedRequests({}).requests.map((request) => request.url)).toEqual(["https://example.com/assets/app.js"]);
  });

  it("filters a read by url glob", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({});
    engine.navigate({ url: FORM_URL });
    const read = engine.readCapturedRequests({ urls: ["https://example.com/sw/*"] });
    expect(read.requests.map((request) => request.url)).toEqual(["https://example.com/sw/sync"]);
  });

  it("omits raw headers and bodies when they are off", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({ rawHeaders: false, captureResponseBodies: false, captureRequestBodies: false });
    engine.navigate({ url: FORM_URL });
    const doc = byUrl(engine.readCapturedRequests({}).requests, FORM_URL);
    expect(doc.rawRequestHeaders).toBeUndefined();
    expect(doc.rawResponseHeaders).toBeUndefined();
    expect(doc).toMatchObject({ bodyState: "none", bodySize: 0 });
    expect(engine.readResponseBody({ requestId: doc.requestId })).toMatchObject({ size: 0, totalSize: 0, eof: true });
  });

  it("truncates a 20 MiB response at the default cap and clamps a cap over the maximum", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({});
    engine.navigate({ url: "https://example.com/big" });
    const big = byUrl(engine.readCapturedRequests({}).requests, "https://example.com/api/big");
    expect(big).toMatchObject({ bodyState: "truncated", bodySize: CAPTURE_LIMITS.responseBodyBytesDefault });
    expect(header(big.responseHeaders, "content-length")).toEqual([String(BIG_BODY_BYTES)]);
    engine.startNetworkCapture({ maxResponseBodyBytes: 64 * 1024 * 1024 });
    engine.navigate({ url: "https://example.com/big" });
    const clamped = byUrl(engine.readCapturedRequests({}).requests, "https://example.com/api/big");
    expect(clamped.bodySize).toBe(CAPTURE_LIMITS.responseBodyBytesMax);
  });

  it("reads a body in chunks up to eof", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({ maxResponseBodyBytes: 10_000_000 });
    engine.navigate({ url: "https://example.com/big" });
    const { requestId } = byUrl(engine.readCapturedRequests({}).requests, "https://example.com/api/big");
    const first = engine.readResponseBody({ requestId, length: 64 * 1024 * 1024 });
    expect(first).toMatchObject({ offset: 0, size: CAPTURE_LIMITS.bodyChunkBytesMax, totalSize: 10_000_000, eof: false });
    const last = engine.readResponseBody({ requestId, offset: 8 * 1024 * 1024 });
    expect(last.size).toBe(10_000_000 - 8 * 1024 * 1024);
    expect(last.eof).toBe(true);
  });

  it("evicts the oldest body over the session budget and keeps the entry", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({ maxTotalBodyBytes: 100 });
    engine.navigate({ url: FORM_URL });
    const doc = byUrl(engine.readCapturedRequests({}).requests, FORM_URL);
    expect(doc).toMatchObject({ bodyState: "evicted", bodySize: 0 });
    expect(() => engine.readResponseBody({ requestId: doc.requestId })).toThrowError(expect.objectContaining({ code: "body_evicted" }));
    const ping = byUrl(engine.readCapturedRequests({}).requests, "https://example.com/sw/sync");
    expect(ping.bodyState).toBe("complete");
  });

  it("names an unknown request with no_such_request", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({});
    expect(() => engine.readResponseBody({ requestId: "req-999" })).toThrowError(expect.objectContaining({ code: "no_such_request" }));
  });

  it("pages a read by since and limit", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({});
    engine.navigate({ url: FORM_URL });
    const first = engine.readCapturedRequests({ limit: 2 });
    expect(first.requests).toHaveLength(2);
    expect(first.cursor).toBe(first.requests[1]?.seq);
    const rest = engine.readCapturedRequests({ since: first.cursor });
    expect(rest.requests.every((request) => request.seq > first.cursor)).toBe(true);
    expect(rest.truncated).toBe(false);
  });
});

describe("url glob and cursor ring", () => {
  it("matches the whole URL, * across slashes and ? as a literal", () => {
    expect(globMatches("*/api/graphql*", "https://app.example.com/api/graphql?x=1")).toBe(true);
    expect(globMatches("https://example.com/a?b", "https://example.com/a?b")).toBe(true);
    expect(globMatches("https://example.com/a?b", "https://example.com/aXb")).toBe(false);
    expect(globMatches("https://example.com/", "https://example.com/x")).toBe(false);
  });

  it("reports truncated when entries after since left the ring", () => {
    const ring = new SeqRing<{ seq: number }>(3);
    for (let seq = 1; seq <= 5; seq += 1) ring.push({ seq });
    expect(ring.read({ since: 0 })).toEqual({ entries: [{ seq: 3 }, { seq: 4 }, { seq: 5 }], cursor: 5, truncated: true });
    expect(ring.read({ since: 2 }).truncated).toBe(false);
    expect(ring.read({ since: 5 })).toEqual({ entries: [], cursor: 5, truncated: false });
  });
});
