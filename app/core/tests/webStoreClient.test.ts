// Web Store client against a local fake update server (profile-extensions spec 2.7, 2.9, D6;
// extensions-marketplace spec 2.9, 2.10, R16, D9). No test reaches the network.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ExtensionRefusalError } from "../src/extensionRefusal.ts";
import { chromeUserAgent, WebStoreTimeoutError, WebStoreUnreachableError } from "../src/storeCatalog/storeRequest.ts";
import {
  PACKAGE_DEADLINES,
  WEB_STORE_UPDATE_URL,
  WebStoreHttpError,
  createWebStoreClient,
  webStoreDownloadUrl,
} from "../src/webStoreClient.ts";

const ID = "nkbihfbeogaeaoehlefnkodbefgpgknn";
const PRODVERSION = "141.0.7390.54";
const FIXTURES = join(import.meta.dirname, "fixtures", "webstore");

type Handler = (request: IncomingMessage, response: ServerResponse) => unknown;

let server: Server;
let base: string;
let requests: URL[];
let headers: IncomingMessage["headers"][];
let handler: Handler;

beforeEach(async () => {
  requests = [];
  headers = [];
  handler = (_request, response) => response.writeHead(500).end();
  server = createServer((request, response) => {
    requests.push(new URL(request.url ?? "/", "http://fake"));
    headers.push(request.headers);
    void Promise.resolve(handler(request, response)).catch((error: unknown) => {
      response.writeHead(599).end(String(error));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/service/update2/crx`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("webStoreDownloadUrl", () => {
  it("builds the exact URL of spec 2.7", () => {
    expect(webStoreDownloadUrl(ID, PRODVERSION)).toBe(
      `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=141.0.7390.54&acceptformat=crx3&x=id%3D${ID}%26uc`,
    );
    expect(WEB_STORE_UPDATE_URL).toBe("https://clients2.google.com/service/update2/crx");
  });
});

describe("download", () => {
  it("sends prodversion and acceptformat=crx3 and follows the redirect", async () => {
    handler = (request, response) => {
      if (request.url?.startsWith("/service/update2/crx")) {
        response.writeHead(302, { location: "/blobs/package.crx" }).end();
      } else {
        response.writeHead(200, { "content-type": "application/x-chrome-extension" }).end(Buffer.from("crx-bytes"));
      }
    };
    const bytes = await createWebStoreClient({ baseUrl: base }).download(ID, PRODVERSION);
    expect(bytes.toString()).toBe("crx-bytes");
    const first = requests[0] as URL;
    expect(first.pathname).toBe("/service/update2/crx");
    expect(first.searchParams.get("response")).toBe("redirect");
    expect(first.searchParams.get("prodversion")).toBe("141.0.7390.54");
    expect(first.searchParams.get("acceptformat")).toBe("crx3");
    expect(first.searchParams.get("x")).toBe(`id=${ID}&uc`);
    expect(requests[1]?.pathname).toBe("/blobs/package.crx");
  });

  it("names the HTTP status and the id on a failure", async () => {
    handler = (_request, response) => response.writeHead(404).end();
    const error = await createWebStoreClient({ baseUrl: base })
      .download(ID, PRODVERSION)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WebStoreHttpError);
    expect((error as WebStoreHttpError).status).toBe(404);
    expect((error as WebStoreHttpError).extensionId).toBe(ID);
    expect((error as Error).message).toBe(`The Chrome Web Store answered HTTP 404 for extension ${ID}.`);
  });

  it("treats 204 (no package) as a failure", async () => {
    handler = (_request, response) => response.writeHead(204).end();
    await expect(createWebStoreClient({ baseUrl: base }).download(ID, PRODVERSION)).rejects.toMatchObject({ status: 204 });
  });

  it("refuses a body over the byte limit", async () => {
    handler = (_request, response) => {
      response.writeHead(200);
      response.end(Buffer.alloc(4096));
    };
    const error = await createWebStoreClient({ baseUrl: base, maxBytes: 1024 })
      .download(ID, PRODVERSION)
      .catch((caught: unknown) => caught);
    expect((error as ExtensionRefusalError).refusal.code).toBe("too_large");
  });
});

describe("latestVersion", () => {
  async function serveFixture(name: string): Promise<void> {
    const xml = await readFile(join(FIXTURES, name));
    handler = (_request, response) => response.writeHead(200, { "content-type": "text/xml" }).end(xml);
  }

  it("asks with x=id%3D<id>%26v%3D<version>%26uc and reads a newer version", async () => {
    await serveFixture("updatecheck-ok.xml");
    const latest = await createWebStoreClient({ baseUrl: base }).latestVersion(ID, "12.4.1", PRODVERSION);
    expect(latest).toEqual({
      version: "13.9.0",
      codebase:
        "https://clients2.googleusercontent.com/crx/blobs/AV8Xwo6_example/NKBIHFBEOGAEAOEHLEFNKODBEFGPGKNN_13_9_0_0.crx",
    });
    const request = requests[0] as URL;
    expect(request.search).toContain(`x=id%3D${ID}%26v%3D12.4.1%26uc`);
    expect(request.searchParams.get("response")).toBe("updatecheck");
    expect(request.searchParams.get("prodversion")).toBe(PRODVERSION);
    expect(request.searchParams.get("acceptformat")).toBe("crx3");
  });

  it("gives null for noupdate", async () => {
    await serveFixture("updatecheck-noupdate.xml");
    expect(await createWebStoreClient({ baseUrl: base }).latestVersion(ID, "13.9.0", PRODVERSION)).toBeNull();
  });

  it("gives null when the answered version is not newer", async () => {
    await serveFixture("updatecheck-ok.xml");
    expect(await createWebStoreClient({ baseUrl: base }).latestVersion(ID, "13.9.0", PRODVERSION)).toBeNull();
  });

  it("fails with the id when the service does not know it", async () => {
    await serveFixture("updatecheck-unknown.xml");
    await expect(
      createWebStoreClient({ baseUrl: base }).latestVersion("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "1.0", PRODVERSION),
    ).rejects.toThrow(/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa: update check status error-unknownApplication/);
  });
});

describe("headers and deadlines (extensions-marketplace spec 2.9, 2.10)", () => {
  const SHORT = { firstByteMs: 150, totalMs: 400 };

  it("sends the Chrome user agent of the engine major, Accept-Language en and no cookie", async () => {
    handler = (_request, response) => response.writeHead(200).end("crx");
    await createWebStoreClient({ baseUrl: base }).download(ID, PRODVERSION);
    await createWebStoreClient({ baseUrl: base })
      .latestVersion(ID, "1.0", PRODVERSION)
      .catch(() => undefined);
    expect(headers).toHaveLength(2);
    for (const sent of headers) {
      expect(sent["user-agent"]).toBe(chromeUserAgent(PRODVERSION));
      expect(sent["accept-language"]).toBe("en");
      expect(sent.cookie).toBeUndefined();
    }
  });

  it("names the platform and only the major version in the user agent", () => {
    expect(chromeUserAgent("141.0.7390.54", "linux")).toBe(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36", // publish-audit: allow version string
    );
    expect(chromeUserAgent("142.0.1.2", "win32")).toContain("(Windows NT 10.0; Win64; x64)"); // publish-audit: allow version string
    expect(chromeUserAgent("142.0.1.2", "darwin")).toContain("(Macintosh; Intel Mac OS X 10_15_7)"); // publish-audit: allow version string
  });

  it("waits 30 seconds for the first byte and 120 seconds in total by default", () => {
    expect(PACKAGE_DEADLINES).toEqual({ firstByteMs: 30_000, totalMs: 120_000 });
  });

  it("fails with WebStoreTimeoutError when no answer comes within the first-byte deadline", async () => {
    handler = () => undefined;
    const client = createWebStoreClient({ baseUrl: base, deadlines: SHORT });
    const error = await client.download(ID, PRODVERSION).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WebStoreTimeoutError);
    expect((error as WebStoreTimeoutError).deadlineMs).toBe(150);
    expect((error as Error).message).toContain(`extension ${ID}`);
    await expect(client.latestVersion(ID, "1.0", PRODVERSION)).rejects.toBeInstanceOf(WebStoreTimeoutError);
  });

  it("fails with WebStoreTimeoutError when the body does not end within the total deadline", async () => {
    handler = (_request, response) => {
      response.writeHead(200);
      response.write("first-bytes");
    };
    const error = await createWebStoreClient({ baseUrl: base, deadlines: SHORT })
      .download(ID, PRODVERSION)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WebStoreTimeoutError);
    expect((error as WebStoreTimeoutError).deadlineMs).toBe(400);
  });

  it("fails with WebStoreUnreachableError and the cause when the connection is refused", async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const error = await createWebStoreClient({ baseUrl: base })
      .download(ID, PRODVERSION)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WebStoreUnreachableError);
    expect((error as Error).message).toContain(`extension ${ID}`);
    expect(String(((error as Error).cause as Error).cause)).toContain("ECONNREFUSED");
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });

  it("fails with WebStoreUnreachableError when the connection drops inside the body", async () => {
    handler = (_request, response) => {
      response.writeHead(200, { "content-length": "1000" });
      response.write("part");
      setTimeout(() => response.destroy(), 20);
    };
    await expect(createWebStoreClient({ baseUrl: base }).download(ID, PRODVERSION)).rejects.toBeInstanceOf(
      WebStoreUnreachableError,
    );
  });
});
