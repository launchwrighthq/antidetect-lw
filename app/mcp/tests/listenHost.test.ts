// The Host check of the MCP port (cookie spec A4): on a loopback bind a foreign
// Host name gets 403 forbidden_host before the agent token check, and a local
// name on any port reaches the tools.

import http from "node:http";
import { describe, expect, it } from "vitest";
import { startMcpServer } from "../src/index.ts";
import { fakeController, singleResolver } from "./fakeController.ts";

const initialize = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "probe", version: "0" } },
});

// fetch sets Host from the URL, so a request with another Host goes through node:http.
function postWithHost(port: number, host: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        path: "/mcp",
        method: "POST",
        headers: { host, "content-type": "application/json", accept: "application/json, text/event-stream" },
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (body += chunk));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    request.on("error", reject);
    request.end(initialize);
  });
}

describe("MCP listen Host check", () => {
  it("answers 403 forbidden_host to a foreign Host name, before the token check", async () => {
    let authorizeCalls = 0;
    const handle = await startMcpServer(singleResolver(fakeController()), {
      enabled: true,
      port: 0,
      authorize: async () => {
        authorizeCalls += 1;
        return (serve) => serve();
      },
    });
    try {
      const port = handle.address!.port;
      for (const host of [`evil.example:${port}`, "evil.example", `127.0.0.1.evil.example:${port}`]) {
        const refused = await postWithHost(port, host);
        expect(refused.status).toBe(403);
        expect(JSON.parse(refused.body)).toMatchObject({ code: "forbidden_host" });
      }
      expect(authorizeCalls).toBe(0);
    } finally {
      await handle.close();
    }
  });

  it("serves a loopback client under every local name, also on another port", async () => {
    const handle = await startMcpServer(singleResolver(fakeController()), { enabled: true, port: 0 });
    try {
      const port = handle.address!.port;
      for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, "LOCALHOST:9999"]) {
        expect((await postWithHost(port, host)).status).toBe(200);
      }
    } finally {
      await handle.close();
    }
  });
});
