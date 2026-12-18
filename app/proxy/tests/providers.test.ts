import { afterEach, describe, expect, it } from "vitest";
import {
  createDataimpulseClient,
  createIproyalClient,
  createJsonHttpClient,
  createProviderClient,
  createWebshareClient,
  createInMemoryKeychain,
  importProviderEndpoints,
  providerApiKeyName,
} from "../src/index.ts";
import { startMockHttpServer, type MockHttpServer, type RecordedRequest } from "./support/mockHttpServer.ts";
// The bodies of the examples of the IPRoyal residential API docs, 2026-12-11:
// docs.iproyal.com/proxies/residential/api/sub-users and .../api/access. The
// docs example of the proxy list shows port 0; the fixture line carries the
// gateway port 12321 and the sub-user of the sub-user example.
import iproyalSubusers from "./fixtures/iproyal/residential-subusers.json" with { type: "json" };
import iproyalProxyList from "./fixtures/iproyal/generate-proxy-list.json" with { type: "json" };

const servers: MockHttpServer[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop();
    if (server) await server.stop();
  }
});

async function withRouter(router: Parameters<typeof startMockHttpServer>[0]): Promise<MockHttpServer> {
  const server = await startMockHttpServer(router);
  servers.push(server);
  return server;
}

function providerRouter(request: RecordedRequest) {
  const auth = request.headers.authorization;
  if (request.path.startsWith("/api/v2/proxy/list/")) {
    if (auth !== "Token webshare-key") return { status: 401, json: { detail: "bad key" } };
    return {
      status: 200,
      json: {
        count: 2,
        results: [
          { proxy_address: "1.1.1.1", port: 8080, username: "wsuser", password: "wspass" },
          { proxy_address: "203.0.113.2", port: 8081, username: "wsuser" },
        ],
      },
    };
  }
  if (request.path.startsWith("/v1/")) {
    if (auth !== "Bearer iproyal-key") return { status: 401, json: { message: "Unauthenticated." } };
    if (request.method === "GET" && request.path.startsWith("/v1/residential-subusers")) return { status: 200, json: iproyalSubusers };
    if (request.method === "POST" && request.path === "/v1/access/generate-proxy-list") return { status: 200, json: iproyalProxyList };
  }
  return undefined;
}

describe("provider imports", () => {
  it("parses the Webshare list and sends the Token header", async () => {
    const server = await withRouter(providerRouter);
    const client = createWebshareClient(createJsonHttpClient(), server.baseUrl);
    const endpoints = await client.listEndpoints("webshare-key");
    expect(endpoints).toEqual([
      { provider: "webshare", type: "HTTP", host: "1.1.1.1", port: 8080, username: "wsuser" },
      { provider: "webshare", type: "HTTP", host: "203.0.113.2", port: 8081, username: "wsuser" },
    ]);
    expect(server.requests[0]?.headers.authorization).toBe("Token webshare-key");
  });

  it("lists the IPRoyal sub-users, then asks a proxy list of each, with the Bearer header", async () => {
    const server = await withRouter(providerRouter);
    const client = createIproyalClient(createJsonHttpClient(), server.baseUrl);
    const endpoints = await client.listEndpoints("iproyal-key", "DE");
    expect(endpoints).toEqual([
      { provider: "iproyal", type: "HTTP", host: "geo.iproyal.com", port: 12321, username: "subuser123" },
    ]);
    expect(server.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "GET /v1/residential-subusers?page=1&per_page=100",
      "POST /v1/access/generate-proxy-list",
    ]);
    expect(server.requests.every((request) => request.headers.authorization === "Bearer iproyal-key")).toBe(true);
    expect(JSON.parse(server.requests[1]!.body)).toEqual({
      format: "{hostname}:{port}:{username}:{password}",
      hostname: "geo.iproyal.com",
      port: "http|https",
      rotation: "random",
      subuser_hash: "02JVRQ5BF83PTW19G1SRD955J0",
      proxy_count: 1,
      location: "_country-de",
    });
  });

  it("asks IPRoyal for no location when no country is given", async () => {
    const server = await withRouter(providerRouter);
    await createIproyalClient(createJsonHttpClient(), server.baseUrl).listEndpoints("iproyal-key");
    expect(JSON.parse(server.requests[1]!.body)).not.toHaveProperty("location");
  });

  it("says to create an IPRoyal sub-user when the account has none", async () => {
    const server = await withRouter(() => ({ status: 200, json: { data: [], meta: { total: 0 } } }));
    const client = createIproyalClient(createJsonHttpClient(), server.baseUrl);
    await expect(client.listEndpoints("iproyal-key")).rejects.toThrow(
      "iproyal lists proxies for sub-users only, and this account has none; create a sub-user in the IPRoyal dashboard, then import again",
    );
  });

  it("refuses an IPRoyal proxy line with no usable port, and does not repeat its password", async () => {
    const server = await withRouter((request) =>
      request.method === "GET" ? { status: 200, json: iproyalSubusers } : { status: 200, json: ["geo.iproyal.com:0:subuser123:securepassword"] },
    );
    const client = createIproyalClient(createJsonHttpClient(), server.baseUrl);
    const failure = client.listEndpoints("iproyal-key");
    await expect(failure).rejects.toThrow('iproyal proxy line for sub-user subuser123 is not host:port:username:password with a port from 1 to 65535 (host "geo.iproyal.com", port "0")');
    await expect(failure).rejects.not.toThrow(/securepassword/);
  });

  it("says that IPRoyal rejected the API key on a 401", async () => {
    const server = await withRouter(providerRouter);
    await expect(createIproyalClient(createJsonHttpClient(), server.baseUrl).listEndpoints("wrong-key")).rejects.toThrow(
      "iproyal rejected the API key",
    );
  });

  it("refuses a DataImpulse import with the manual gateway setup and sends no request", async () => {
    const client = createDataimpulseClient();
    await expect(client.listEndpoints("dataimpulse-key")).rejects.toThrow(
      "dataimpulse has no API that lists proxies: every DataImpulse proxy is the gateway gw.dataimpulse.com, port 823 for HTTP or 824 for SOCKS5, with the proxy login of your dashboard. Add it as a manual proxy",
    );
  });

  it("throws a named error when a provider rejects the key", async () => {
    const server = await withRouter(providerRouter);
    const client = createWebshareClient(createJsonHttpClient(), server.baseUrl);
    await expect(client.listEndpoints("wrong-key")).rejects.toThrow(/webshare rejected the API key/);
  });

  it("passes the exit country to the provider request when one is given", async () => {
    const server = await withRouter(providerRouter);
    const client = createWebshareClient(createJsonHttpClient(), server.baseUrl);
    await client.listEndpoints("webshare-key", "US");
    expect(server.requests[0]?.path).toContain("country_code__in=US");

  });

  it("omits the country param when none is given", async () => {
    const server = await withRouter(providerRouter);
    const client = createWebshareClient(createJsonHttpClient(), server.baseUrl);
    await client.listEndpoints("webshare-key");
    expect(server.requests[0]?.path).not.toContain("country_code__in=");
  });

  it("dispatches to each provider through the service client", async () => {
    const server = await withRouter(providerRouter);
    const client = createProviderClient({
      baseUrls: { iproyal: server.baseUrl, webshare: server.baseUrl },
    });
    const webshare = await client.listEndpoints("webshare", "webshare-key");
    const iproyal = await client.listEndpoints("iproyal", "iproyal-key");
    expect(webshare[0]?.provider).toBe("webshare");
    expect(iproyal[0]?.provider).toBe("iproyal");
  });

  it("reads the API key from the keychain", async () => {
    const server = await withRouter(providerRouter);
    const client = createProviderClient({ baseUrls: { webshare: server.baseUrl } });
    const keychain = createInMemoryKeychain({ [providerApiKeyName("webshare")]: "webshare-key" });
    const endpoints = await importProviderEndpoints("webshare", keychain, client);
    expect(endpoints).toHaveLength(2);
  });

  it("refuses an import when no key is stored", async () => {
    const client = createProviderClient();
    const keychain = createInMemoryKeychain();
    await expect(importProviderEndpoints("iproyal", keychain, client)).rejects.toThrow(
      /no API key stored for provider iproyal/,
    );
  });
});
