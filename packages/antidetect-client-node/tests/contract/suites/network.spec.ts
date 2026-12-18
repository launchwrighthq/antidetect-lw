// Response waits and captures on FakeSession and on the fake engine (browser-client spec 2.2, 2.3,
// D3, D11). The fake engine records each navigation as a document request with status 200.

import { describe, expect, it } from "vitest";
import { TimeoutError } from "../../../src/errors.ts";
import type { Request } from "../../../src/network.ts";
import { basePage, fakeOnly, rejection, withSession, type BackendSource } from "../backend.ts";
import { OTHER_URL } from "../base_page.ts";

const SHORT_MS = 300;

function only(requests: Request[], url: string): Request {
  const found = requests.filter((request) => request.url === url);
  expect(found).toHaveLength(1);
  return found[0]!;
}

export function networkSuite(backend: BackendSource): void {
  describe("network", () => {
    it("[network.expect_response_returns_the_response_the_action_caused] expectResponse returns the response the action caused", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        fakeOnly(backend(), session, (fake) =>
          fake.addResponse(OTHER_URL, { body: "<html>inbox</html>", resourceType: "document", headers: { "content-type": "text/html" } }),
        );
        const response = await session.expectResponse("*/inbox", () => session.navigate(OTHER_URL), { method: "GET", timeoutMs: 5000 });
        expect([response.status, response.url]).toEqual([200, OTHER_URL]);
        expect(response.request.method).toBe("GET");
        expect(Buffer.isBuffer(await response.body())).toBe(true);
        expect(typeof response.headers).toBe("object");
      }));

    it("[network.expect_response_miss_raises_timeout] an expectResponse miss throws TimeoutError", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const caught = await rejection(session.expectResponse("*/never*", () => undefined, { timeoutMs: SHORT_MS }));
        expect(caught).toBeInstanceOf(TimeoutError);
        expect(caught.code).toBe("timeout");
      }));

    it("[network.capture_lists_requests_and_bodies] a capture lists requests and bodies", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        fakeOnly(backend(), session, (fake) => fake.addResponse(OTHER_URL, { body: Buffer.from("<html>inbox</html>"), resourceType: "document" }));
        const capture = await session.capture({ urls: ["https://example.com/*"] });
        await session.navigate(OTHER_URL);
        const request = only(await capture.requests(), OTHER_URL);
        expect(request.method).toBe("GET");
        expect(capture.cursor).toBeGreaterThanOrEqual(request.seq);
        expect(await capture.requests({ since: capture.cursor })).toEqual([]);
        const response = request.response;
        expect(response?.status).toBe(200);
        expect(response?.ok).toBe(true);
        const body = await response!.body();
        expect(Buffer.isBuffer(body)).toBe(true);
        expect((await capture.body(request.requestId)).equals(body)).toBe(true);
        expect(await response!.text()).toContain("inbox");
        await capture.stop();
      }));

    it("[network.wire_headers_carry_cookie_and_set_cookie] the wire headers carry Cookie and Set-Cookie", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        fakeOnly(backend(), session, (fake) =>
          fake.addResponse(OTHER_URL, {
            body: "<html>inbox</html>",
            resourceType: "document",
            rawRequestHeaders: [["Cookie", "sid=sid-example.com; prefs=theme=light"]],
            rawResponseHeaders: [["Set-Cookie", "sid=sid-example.com; Path=/; HttpOnly"]],
          }),
        );
        const capture = await session.capture({ urls: ["*/inbox"] });
        let request: Request;
        try {
          await session.navigate(OTHER_URL);
          request = only(await capture.requests(), OTHER_URL);
        } finally {
          await capture.stop();
        }
        const sent = Object.fromEntries((request.rawHeaders ?? []).map(([name, value]) => [name.toLowerCase(), value]));
        expect(sent.cookie).toContain("sid=sid-example.com");
        const received = (request.response?.rawHeaders ?? []).filter(([name]) => name.toLowerCase() === "set-cookie").map(([, value]) => value);
        expect(received.some((value) => value.startsWith("sid="))).toBe(true);
        expect(request.response?.headers).not.toHaveProperty("set-cookie");
      }));

    it("[network.graphql_request_fields_on_the_fake] GraphQL request fields on the fake", async (context) => {
      // No fake engine fixture sends a GraphQL request with wire headers.
      if (!backend().scripted) context.skip();
      await withSession(backend(), async (session) => {
        await basePage(backend(), session);
        fakeOnly(backend(), session, (fake) =>
          fake.addResponse("https://api.example.com/api/graphql", {
            method: "POST",
            body: { data: { ok: true } },
            requestHeaders: { "x-api-key": "demo-key" },
            requestBody: "query=items&page=2&limit=10",
            rawRequestHeaders: [["Cookie", "theme=dark; lang=en"]],
            rawResponseHeaders: [["Set-Cookie", "a=1"], ["Set-Cookie", "b=2"]],
          }),
        );
        const capture = await session.capture({ urls: ["*/api/graphql*"] });
        const requests = await capture.requests();
        await capture.stop();
        expect(requests).toHaveLength(1);
        const request = requests[0]!;
        expect(request.headers["x-api-key"]).toBe("demo-key");
        expect(request.postDataForm().query).toBe("items");
        expect(Object.fromEntries(request.rawHeaders ?? []).Cookie?.startsWith("theme=")).toBe(true);
        expect(request.response?.rawHeaders).toEqual([["Set-Cookie", "a=1"], ["Set-Cookie", "b=2"]]);
        expect(await request.response?.json()).toEqual({ data: { ok: true } });
      });
    });
  });
}
