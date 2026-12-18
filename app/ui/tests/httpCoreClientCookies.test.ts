import { describe, expect, it, vi } from "vitest";
import { CoreApiError, HttpCoreClient } from "../src/api/client.ts";

type FetchArgs = [input: string, init?: RequestInit];

function fetchMock(response: () => Response) {
  return vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(async () => response());
}

function clientWith(fetchImpl: ReturnType<typeof fetchMock>): HttpCoreClient {
  return new HttpCoreClient({ fetchImpl: fetchImpl as unknown as typeof fetch });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("HttpCoreClient cookie routes (cookie-import-export 2.8, 2.9)", () => {
  it("posts the raw file bytes with the format, mode and dry run in the query", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ state: "preview", entries: [] }));
    const file = new Blob(["# Netscape HTTP Cookie File\n"]);
    const report = await clientWith(fetchImpl).importCookies("p 1", file, { format: "netscape", mode: "replace", dryRun: true });

    expect(report).toEqual({ state: "preview", entries: [] });
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/profiles/p%201/cookies/import?format=netscape&mode=replace&dryRun=true");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "content-type": "application/octet-stream" });
    expect(init?.body).toBe(file);
  });

  it("reads the export file, its filename and the count and left-out headers", async () => {
    const fetchImpl = fetchMock(
      () =>
        new Response("# Netscape HTTP Cookie File\n", {
          status: 200,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "content-disposition": 'attachment; filename="Shopper-US-01-cookies-2026-11-23.txt"',
            "x-cookie-export-count": "212",
            "x-cookie-export-left-out": JSON.stringify({ partitioned: 2, unrepresentable: 1, sameSiteLost: 40 }),
          },
        }),
    );
    const file = await clientWith(fetchImpl).exportCookies("p1", { format: "netscape", domains: ["example.com"] });

    expect(file.filename).toBe("Shopper-US-01-cookies-2026-11-23.txt");
    expect(file.count).toBe(212);
    expect(file.leftOut).toEqual({ partitioned: 2, unrepresentable: 1, sameSiteLost: 40 });
    expect(await file.blob.text()).toBe("# Netscape HTTP Cookie File\n");
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/profiles/p1/cookies/export");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({ format: "netscape", domains: ["example.com"] });
  });

  it("gives the code of a stopped-profile export refusal", async () => {
    const fetchImpl = fetchMock(() =>
      jsonResponse({ code: "not_launched", message: "start the profile to export its cookies" }, 409),
    );
    const error = await clientWith(fetchImpl).exportCookies("p1", { format: "json" }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CoreApiError);
    expect(error).toMatchObject({ status: 409, code: "not_launched", message: "start the profile to export its cookies" });
  });

  it("reads the cookie state with GET", async () => {
    const state = { running: false, pending: null, lastImport: null };
    const fetchImpl = fetchMock(() => jsonResponse(state));

    expect(await clientWith(fetchImpl).getCookieState("p1")).toEqual(state);
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/profiles/p1/cookies");
    expect(init?.method).toBe("GET");
  });

  it("cancels a pending import with DELETE and reads the 204", async () => {
    const fetchImpl = fetchMock(() => new Response(null, { status: 204 }));

    await expect(clientWith(fetchImpl).cancelPendingCookieImport("p1")).resolves.toBeUndefined();
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/profiles/p1/cookies/import/pending");
    expect(init?.method).toBe("DELETE");
  });

  it("deletes all cookies through the clear_cookies tool route", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ removed: 214 }));

    await clientWith(fetchImpl).clearCookies("p1");
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/profiles/p1/tools/clear_cookies");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({});
  });

  it("sends the display of a hidden launch and no body for a visible one", async () => {
    const fetchImpl = fetchMock(() => jsonResponse({ sessionId: "s1", display: "hidden" }));
    const client = clientWith(fetchImpl);

    await client.launchProfile("p1", "hidden");
    await client.launchProfile("p1");
    const [, hidden] = fetchImpl.mock.calls[0] as FetchArgs;
    const [, visible] = fetchImpl.mock.calls[1] as FetchArgs;
    expect(JSON.parse(hidden?.body as string)).toEqual({ display: "hidden" });
    expect(visible?.body).toBeUndefined();
  });
});
