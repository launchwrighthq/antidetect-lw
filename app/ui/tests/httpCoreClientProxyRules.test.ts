import { describe, expect, it, vi } from "vitest";
import { HttpCoreClient } from "../src/api/client.ts";

// The routes of tab-and-domain-proxy spec 2.9, as the core serves them.
function clientFor(body: unknown, status = 200) {
  const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
  );
  const sent = () => {
    const [url, init] = fetchImpl.mock.calls[0]!;
    return [init?.method, url, init?.body === undefined ? undefined : JSON.parse(init.body as string)];
  };
  return { client: new HttpCoreClient({ fetchImpl: fetchImpl as unknown as typeof fetch }), fetchImpl, sent };
}

const PROXY = { type: "HTTP" as const, host: "198.51.100.1", port: 8080 };

describe("HttpCoreClient tab and domain proxy routes", () => {
  it.each([
    ["listProxyRules", (c: HttpCoreClient) => c.listProxyRules("p 1"), ["GET", "/api/profiles/p%201/proxy/rules", undefined]],
    [
      "setDomainRules",
      (c: HttpCoreClient) => c.setDomainRules("p1", [{ id: "r1", domains: ["a.example"] }, { domains: ["b.example"], proxy: PROXY }]),
      [
        "PUT",
        "/api/profiles/p1/proxy/domain-rules",
        { rules: [{ id: "r1", domains: ["a.example"] }, { domains: ["b.example"], proxy: PROXY }] },
      ],
    ],
    ["checkProxyRule", (c: HttpCoreClient) => c.checkProxyRule("p1", "r1"), ["POST", "/api/profiles/p1/proxy/rules/r1/check", undefined]],
    ["renewProxyRule", (c: HttpCoreClient) => c.renewProxyRule("p1", "r1"), ["POST", "/api/profiles/p1/proxy/rules/r1/renew", undefined]],
    ["setTabProxy", (c: HttpCoreClient) => c.setTabProxy("p1", "t/1", PROXY), ["PUT", "/api/profiles/p1/tabs/t%2F1/proxy", { proxy: PROXY }]],
    ["clearTabProxy", (c: HttpCoreClient) => c.clearTabProxy("p1", "t1"), ["DELETE", "/api/profiles/p1/tabs/t1/proxy", undefined]],
  ])("%s", async (_name, call, expected) => {
    const { client, sent } = clientFor({});
    await call(client);
    expect(sent()).toEqual(expected);
  });

  it("keeps the code of an error", async () => {
    const refused = clientFor({ code: "proxy_unreachable", message: "the proxy does not answer" }, 422);
    await expect(refused.client.setTabProxy("p1", "t1", PROXY)).rejects.toMatchObject({
      status: 422,
      code: "proxy_unreachable",
      message: "the proxy does not answer",
    });
  });

  it("lists the tabs through the list_tabs tool", async () => {
    const { client, sent } = clientFor({ tabs: [{ id: "t1" }] });
    expect(await client.listTabs("p1")).toEqual([{ id: "t1" }]);
    expect(sent()).toEqual(["POST", "/api/profiles/p1/tools/list_tabs", {}]);
  });

  it("reads the tab proxy requests with a cursor, a wait and a signal", async () => {
    const first = clientFor({ events: [], cursor: 4 });
    expect(await first.client.readTabProxyRequests()).toEqual({ events: [], cursor: 4 });
    expect(first.sent()[1]).toBe("/api/tab-proxy-requests");

    const next = clientFor({ events: [], cursor: 4 });
    const stop = new AbortController();
    await next.client.readTabProxyRequests({ since: 0, waitMs: 25_000 }, stop.signal);
    expect(next.sent()[1]).toBe("/api/tab-proxy-requests?since=0&waitMs=25000");
    expect(next.fetchImpl.mock.calls[0]![1]?.signal).toBe(stop.signal);
  });
});
