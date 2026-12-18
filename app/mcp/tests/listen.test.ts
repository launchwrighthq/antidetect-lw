// The listen address behavior of spec 3.1. The MCP server is off by default. On,
// it binds 127.0.0.1 and accepts a TCP connection, which proves it listens.

import { describe, expect, it } from "vitest";
import net from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startMcpServer } from "../src/index.ts";
import { fakeController, singleResolver } from "./fakeController.ts";

function tcpConnects(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, host, () => {
      socket.end();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

describe("startMcpServer", () => {
  it("is off by default", async () => {
    const handle = await startMcpServer(singleResolver(fakeController()));
    expect(handle.enabled).toBe(false);
    expect(handle.address).toBeNull();
    await handle.close();
  });

  it("listens on 127.0.0.1 when enabled", async () => {
    const handle = await startMcpServer(singleResolver(fakeController()), { enabled: true, port: 0 });
    expect(handle.enabled).toBe(true);
    expect(handle.address?.host).toBe("127.0.0.1");
    expect(handle.address?.port).toBeGreaterThan(0);
    expect(await tcpConnects("127.0.0.1", handle.address!.port)).toBe(true);
    await handle.close();
  });

  it("answers every request of one MCP client over Streamable HTTP", async () => {
    const handle = await startMcpServer(singleResolver(fakeController()), { enabled: true, port: 0 });
    const client = new Client({ name: "http-agent", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${handle.address!.port}/mcp`)));
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).toContain("set_input_files");
    for (let round = 0; round < 2; round += 1) {
      const listed = await client.callTool({ name: "list_profiles", arguments: {} });
      expect(listed.isError).toBeFalsy();
      expect(listed.structuredContent).toEqual({
        profiles: [{ id: "p1", name: "Profile 1", focused: true, launched: true, engine: "fake", cdp: null }],
      });
    }
    await client.close();
    await handle.close();
  });
});
