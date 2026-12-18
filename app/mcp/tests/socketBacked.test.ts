// The MCP server over the real engine-host automation client. The controller is
// the fake engine behind its line-delimited JSON socket, reached through
// connectEngineClient. This proves that EngineController.call is the engine-host
// client's call and that a tool call crosses the real IPC and changes the page.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Snapshot } from "@antidetect/contracts";
import {
  FakeEngine,
  makeHandlers,
  createEngineServer,
  connectEngineClient,
  sampleDesktopConfig,
  type EngineClient,
} from "@antidetect/fake-engine";
import { createMcpServer, type EngineController } from "../src/index.ts";
import { singleResolver } from "./fakeController.ts";

describe("MCP over the engine socket", () => {
  let dir: string;
  let engineServer: net.Server;
  let engineClient: EngineClient;
  let client: Client;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-mcp-"));
    const socketPath = join(dir, "engine.sock");
    engineServer = await createEngineServer(makeHandlers(new FakeEngine()), socketPath);
    engineClient = await connectEngineClient(socketPath);
    const controller: EngineController = {
      call: engineClient.call.bind(engineClient),
      pointAt: () => Promise.reject(new Error("the engine socket alone plans no pointer path")),
      keyboard: () => Promise.reject(new Error("the engine socket alone plans no key timing")),
    };
    await controller.call("launch", {
      deviceConfig: sampleDesktopConfig(),
      proxy: null,
      userDataDir: "/tmp/socket-profile",
    });
    const mcpServer = createMcpServer(singleResolver(controller));
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcpServer.connect(serverTransport);
    client = new Client({ name: "test-agent", version: "0.0.0" });
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    await client.close();
    await engineClient.close();
    await new Promise<void>((resolve) => engineServer.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  it("navigates and types through the socket", async () => {
    await client.callTool({ name: "navigate", arguments: { url: "https://example.com/account" } });
    const typed = await client.callTool({ name: "type", arguments: { ref: "e2", text: "agent" } });
    expect(typed.isError).toBeFalsy();
    const snap = (await client.callTool({ name: "snapshot", arguments: {} })) as CallToolResult;
    const snapshot = snap.structuredContent as unknown as Snapshot;
    expect(snapshot.title).toBe("example.com/account");
    const search = snapshot.tree.children.find((node) => node.ref === "e2");
    expect(search?.value).toBe("agent");
  });
});
