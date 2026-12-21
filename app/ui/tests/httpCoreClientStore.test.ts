// The store routes of the HTTP client and the text of each store failure code (marketplace spec
// 2.4 to 2.6, 2.9, R15).

import { describe, expect, it, vi } from "vitest";
import { CoreApiError, HttpCoreClient } from "../src/api/client.ts";

type FetchArgs = [input: string, init?: RequestInit];

const UBLOCK = "ddkjiahejlhfcafbddmgiahcphecmpfh";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function clientWith(response: () => Response) {
  const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(async () => response());
  return { client: new HttpCoreClient({ fetchImpl: fetchImpl as unknown as typeof fetch }), fetchImpl };
}

async function failure(run: Promise<unknown>): Promise<CoreApiError> {
  const caught = await run.then(
    () => null,
    (error: unknown) => error,
  );
  expect(caught).toBeInstanceOf(CoreApiError);
  return caught as CoreApiError;
}

describe("HttpCoreClient store routes", () => {
  it("reads the popular list from GET /api/store/popular", async () => {
    const items = [{ id: UBLOCK, name: "uBlock Origin Lite", category: "privacy" }];
    const { client, fetchImpl } = clientWith(() => jsonResponse({ items }));

    expect(await client.listPopularExtensions()).toEqual(items);
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/store/popular");
    expect(init?.method).toBe("GET");
  });

  it("sends the encoded query to GET /api/store/search", async () => {
    const items = [{ id: UBLOCK, name: "uBlock Origin Lite" }];
    const { client, fetchImpl } = clientWith(() => jsonResponse({ items }));

    expect(await client.searchStore("ad block & more")).toEqual(items);
    expect((fetchImpl.mock.calls[0] as FetchArgs)[0]).toBe("/api/store/search?q=ad%20block%20%26%20more");
  });

  it("names the store, stage and library icon routes", () => {
    const { client, fetchImpl } = clientWith(() => jsonResponse({}));

    expect(client.storeIconUrl(UBLOCK)).toBe(`/api/store/icon/${UBLOCK}`);
    expect(client.stagedExtensionIconUrl("stage 1")).toBe("/api/extensions/stage/stage%201/icon");
    expect(client.extensionIconUrl(UBLOCK)).toBe(`/api/extensions/${UBLOCK}/icon`);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("commits a stage with the group ids", async () => {
    const { client, fetchImpl } = clientWith(() => jsonResponse({ id: UBLOCK, liveLoad: [] }));

    await client.commitStagedExtension("stage-1", { groupIds: ["g-default", "g-shop"], acceptRisks: ["proxy_permission"] });
    const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
    expect(url).toBe("/api/extensions/stage/stage-1/commit");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({ groupIds: ["g-default", "g-shop"], acceptRisks: ["proxy_permission"] });
  });

  it("commits a stage with no body when no groups are given", async () => {
    const { client, fetchImpl } = clientWith(() => jsonResponse({ id: UBLOCK }));

    await client.commitStagedExtension("stage-1");
    expect((fetchImpl.mock.calls[0] as FetchArgs)[1]?.body).toBeUndefined();
  });
});

describe("codeText of the store failures (2.9)", () => {
  const rows: [code: string, status: number, fields: Record<string, unknown>, text: string][] = [
    ["invalid_store_ref", 422, {}, "This is not a Chrome Web Store link or an extension id."],
    ["web_store_unreachable", 502, {}, "Cannot reach the Chrome Web Store. Check this computer's connection."],
    ["web_store_timeout", 504, {}, "The Chrome Web Store did not answer in time."],
    ["web_store_no_version", 422, { status: 204, chromeMajor: 141 }, "The store has no version of this extension for Chrome 141."],
    ["web_store_not_found", 404, {}, "The store has no extension with this id."],
    ["web_store_failed", 502, { status: 500 }, "The Chrome Web Store answered HTTP 500."],
    ["web_store_search_unreadable", 502, {}, "The store search changed. Paste the extension link instead."],
    ["engine_not_installed", 422, {}, "Install an engine first. The store needs the engine's Chrome version."],
  ];

  it.each(rows)("shows the text of %s", async (code, status, fields, text) => {
    const { client } = clientWith(() => jsonResponse({ message: "raw server text", code, ...fields }, status));

    const error = await failure(client.stageExtensionFromStore(UBLOCK));
    expect(error.message).toBe(text);
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
  });

  it("shows the same texts for a failed search", async () => {
    const { client } = clientWith(() => jsonResponse({ message: "raw", code: "web_store_search_unreadable" }, 502));

    const error = await failure(client.searchStore("metamask"));
    expect(error.message).toBe("The store search changed. Paste the extension link instead.");
  });

  it("keeps the server text of engine_not_installed outside a store call", async () => {
    const { client } = clientWith(() => jsonResponse({ message: "no usable engine is installed", code: "engine_not_installed" }, 422));

    const error = await failure(client.launchProfile("p-1"));
    expect(error.message).toBe("no usable engine is installed");
  });

  it("keeps the server text of web_store_failed when the body names no status", async () => {
    const { client } = clientWith(() => jsonResponse({ message: "HTTP 500", code: "web_store_failed" }, 502));

    const error = await failure(client.stageExtensionFromStore(UBLOCK));
    expect(error.message).toBe("HTTP 500");
  });
});
