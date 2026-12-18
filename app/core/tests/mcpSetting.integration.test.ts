// The Settings MCP switch (app spec R32, 3.1) controls the MCP endpoint: off by
// default, on and off at once on PATCH /api/settings. ANTIDETECT_MCP_ENABLED
// overrides it, and a PATCH that contradicts the override answers 422.

import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppSettings } from "../src/index.ts";
import { mcpEnabledFromEnv } from "../src/config.ts";
import { requestJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.end();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

describe("mcpEnabledFromEnv", () => {
  it("reads true and false, leaves an unset or empty value to Settings, and refuses any other value", () => {
    expect(mcpEnabledFromEnv("true")).toBe(true);
    expect(mcpEnabledFromEnv("false")).toBe(false);
    expect(mcpEnabledFromEnv(undefined)).toBeUndefined();
    expect(mcpEnabledFromEnv("")).toBeUndefined();
    expect(() => mcpEnabledFromEnv("yes")).toThrow('ANTIDETECT_MCP_ENABLED is "yes"; set true, false, or leave it unset so Settings decide');
  });
});

describe("the Settings MCP switch", { timeout: 30_000 }, () => {
  let dir: string;
  let harness: CoreHarness | undefined;

  async function start(enabled: boolean | undefined): Promise<{ harness: CoreHarness; port: number }> {
    dir = await mkdtemp(join(tmpdir(), "antidetect-mcp-setting-"));
    const port = await freePort();
    harness = await startCoreHarness(dir, undefined, { mcp: { enabled, port } });
    return { harness, port };
  }

  afterEach(async () => {
    await harness?.service.stop();
    harness = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  it("is off by default, and a PATCH opens and closes the endpoint at once", async () => {
    const { harness, port } = await start(undefined);
    expect((await requestJson<AppSettings>(harness.base, "GET", "/api/settings")).body.mcpEnabled).toBe(false);
    expect(await listening(port)).toBe(false);

    const on = await requestJson<AppSettings>(harness.base, "PATCH", "/api/settings", { mcpEnabled: true });
    expect(on.body.mcpEnabled).toBe(true);
    expect(await listening(port)).toBe(true);

    await requestJson(harness.base, "PATCH", "/api/settings", { mcpEnabled: false });
    expect(await listening(port)).toBe(false);
  });

  it("starts the endpoint when the stored switch is on", async () => {
    const first = await start(undefined);
    await requestJson(first.harness.base, "PATCH", "/api/settings", { mcpEnabled: true });
    await first.harness.service.stop();
    harness = await startCoreHarness(dir, undefined, { mcp: { enabled: undefined, port: first.port } });
    expect(await listening(first.port)).toBe(true);
  });

  it("follows the environment override and refuses a PATCH that contradicts it", async () => {
    const { harness, port } = await start(false);
    expect(await listening(port)).toBe(false);
    const refused = await requestJson(harness.base, "PATCH", "/api/settings", { mcpEnabled: true });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({
      code: "invalid_setting",
      message: "ANTIDETECT_MCP_ENABLED=false in the core environment sets the MCP server; remove it from the core service to use this switch",
    });
    const same = await requestJson(harness.base, "PATCH", "/api/settings", { mcpEnabled: false, autostart: true });
    expect(same.status).toBe(200);
  });
});
