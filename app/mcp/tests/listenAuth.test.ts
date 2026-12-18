// The team gate of the MCP listen address (team-sharing spec 2.4 step 7,
// R112): a refused call gets 401 before any tool runs; with no gate the
// server answers as before.

import { describe, expect, it } from "vitest";
import { startMcpServer } from "../src/index.ts";
import { fakeController, singleResolver } from "./fakeController.ts";

const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "probe", version: "0" } },
};

function post(port: number, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify(initialize),
  });
}

describe("MCP listen authorize", () => {
  it("answers 401 when authorize refuses, before dispatch", async () => {
    const seen: Array<[string | undefined, string]> = [];
    const handle = await startMcpServer(singleResolver(fakeController()), {
      enabled: true,
      port: 0,
      authorize: async (authorization, remoteAddress) => {
        seen.push([authorization, remoteAddress]);
        return authorization === "Bearer avp_good_token" ? (serve) => serve() : null;
      },
    });
    try {
      const refused = await post(handle.address!.port);
      expect(refused.status).toBe(401);
      expect(await refused.json()).toMatchObject({ code: "unauthorized" });
      const admitted = await post(handle.address!.port, { authorization: "Bearer avp_good_token" });
      expect(admitted.status).toBe(200);
      expect(seen[0]![0]).toBeUndefined();
      expect(seen[0]![1]).toMatch(/127\.0\.0\.1$/);
    } finally {
      await handle.close();
    }
  });

  it("serves every call when no authorize is given", async () => {
    const handle = await startMcpServer(singleResolver(fakeController()), { enabled: true, port: 0 });
    try {
      expect((await post(handle.address!.port)).status).toBe(200);
    } finally {
      await handle.close();
    }
  });
});
