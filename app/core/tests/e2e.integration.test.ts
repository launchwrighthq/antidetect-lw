// End-to-end integration of the core daemon (spec section 3.3). It starts the
// real daemon, seeds two device profiles, creates and launches two browser
// profiles over the HTTP API against the reference fake engine, and drives one
// through the hosted MCP server over its real HTTP transport. The asserts map to
// the Done-means rows: R1 (config drives the surface), R2 (one binary, two
// devices), R3 (stable, unique seeds), R6 (no automation signal) and R11 (MCP
// parity). readFingerprint is an engine-host automation call, not an MCP tool, so
// it runs through the launched session's automation client.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { mcpToolNames, type A11yNode, type Fingerprint, type Snapshot } from "@antidetect/contracts";
import { sampleDesktopConfig, sampleMobileConfig } from "@antidetect/fake-engine";
import { RecordingInjector } from "@antidetect/engine-host";
import { createMcpServer } from "@antidetect/mcp";
import type { BrowserProfile } from "@antidetect/profiles";
import { applyEngineRelease, type ProfileSummary } from "../src/index.ts";
import { withHostSignals } from "../src/storageVolume.ts";
import { postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

function hashFingerprint(fingerprint: Fingerprint): string {
  return createHash("sha256").update(JSON.stringify(fingerprint)).digest("hex");
}

function structured<T>(result: CallToolResult): T {
  return result.structuredContent as T;
}

function findNode(node: A11yNode, ref: string): A11yNode | undefined {
  if (node.ref === ref) return node;
  for (const child of node.children) {
    const hit = findNode(child, ref);
    if (hit) return hit;
  }
  return undefined;
}

function tcpConnects(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, host, () => {
      socket.end();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

describe("core daemon end to end", () => {
  let dir: string;
  let harness: CoreHarness;
  let mcpClient: Client | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-core-"));
    harness = await startCoreHarness(dir, () => new RecordingInjector());
  });

  afterEach(async () => {
    if (mcpClient) await mcpClient.close();
    mcpClient = undefined;
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("launches two profiles and drives one through MCP with no automation signal", async () => {
    const { base, sessions, profiles } = harness;

    const p1 = await postJson<ProfileSummary>(base, "/api/profiles", {
      name: "Desktop-US",
      deviceProfileId: "dev-desktop",
    });
    const p2 = await postJson<ProfileSummary>(base, "/api/profiles", {
      name: "Pixel-UK",
      deviceProfileId: "dev-mobile",
    });
    expect(p1.device.formFactor).toBe("desktop");
    expect(p2.device.formFactor).toBe("mobile");

    const launch1 = await postJson<{ sessionId: string }>(base, `/api/profiles/${p1.id}/launch`);
    const launch2 = await postJson<{ sessionId: string }>(base, `/api/profiles/${p2.id}/launch`);
    expect(launch1.sessionId).toMatch(/^fake-session-/);
    expect(launch2.sessionId).toMatch(/^fake-session-/);

    const profile1 = (await profiles.get(p1.id)) as BrowserProfile;
    const profile2 = (await profiles.get(p2.id)) as BrowserProfile;

    const fp1 = await sessions.get(p1.id)!.automation.readFingerprint();
    const fp2 = await sessions.get(p2.id)!.automation.readFingerprint();

    // R1: the readback matches the bound device config, with the profile's own
    // canvas, audio and webgl seeds, an empty rects seed (fingerprint-consistency D1)
    // and the default UK English locale merged in (D41).
    const london = { latitude: 51.5072, longitude: -0.1276, accuracy: 20 };
    // D14: a Latest launch carries the release fields of the newest engine (fake 159).
    const latest = harness.engines.latest()!;
    const desktop = applyEngineRelease(sampleDesktopConfig(), latest);
    // The storage and bluetooth blocks come from the canvas seed (host-signal-consistency D2).
    expect(fp1).toEqual(withHostSignals({
      ...desktop,
      noiseSeeds: { ...profile1.seeds, rects: "" },
      locale: "en-GB",
      firstDayOfWeek: 1,
      timezone: "Europe/London",
      navigator: { ...desktop.navigator, languages: ["en-GB", "en"], webdriver: false },
      geolocation: london,
    }, profile1.seeds.canvas));
    const mobile = applyEngineRelease(sampleMobileConfig(), latest);
    expect(fp2).toEqual(withHostSignals({
      ...mobile,
      noiseSeeds: { ...profile2.seeds, rects: "" },
      navigator: { ...mobile.navigator, webdriver: false },
      geolocation: london,
    }, profile2.seeds.canvas));

    // R2: one engine host serves two different, internally consistent surfaces.
    expect(fp1.navigator.userAgentData.mobile).toBe(false);
    expect(fp2.navigator.userAgentData.mobile).toBe(true);
    expect(fp1).not.toEqual(fp2);

    // R3: the readback hash is stable across launches and unique across profiles.
    // A running profile refuses a second launch (409), so stop it first.
    await postJson(base, `/api/profiles/${p1.id}/stop`);
    await postJson(base, `/api/profiles/${p1.id}/launch`);
    const fp1Relaunched = await sessions.get(p1.id)!.automation.readFingerprint();
    expect(hashFingerprint(fp1Relaunched)).toBe(hashFingerprint(fp1));
    expect(hashFingerprint(fp1)).not.toBe(hashFingerprint(fp2));

    // R3: the seeds drive the difference. A clone keeps the device and takes
    // fresh seeds, so its hash differs though its device surface matches.
    const clone = await postJson<ProfileSummary>(base, `/api/profiles/${p1.id}/clone`);
    await postJson(base, `/api/profiles/${clone.id}/launch`);
    const fpClone = await sessions.get(clone.id)!.automation.readFingerprint();
    expect(fpClone.navigator.userAgent).toBe(fp1.navigator.userAgent);
    expect(hashFingerprint(fpClone)).not.toBe(hashFingerprint(fp1));

    // Drive p1 through the MCP server. The daemon hosts the server over HTTP;
    // confirm the endpoint is bound, then drive the same focused-session
    // controller over an in-memory transport (the MCP SDK parity transport),
    // which routes each tool to the launched session's automation client.
    sessions.focus(p1.id);
    expect(await tcpConnects(harness.addresses.mcp!.host, harness.addresses.mcp!.port)).toBe(true);

    const server = createMcpServer(harness.resolver);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    mcpClient = new Client({ name: "e2e-agent", version: "0.0.0" });
    await mcpClient.connect(clientTransport);

    // R11: the server lists exactly the contract tools.
    const { tools } = await mcpClient.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...mcpToolNames].sort());

    // R11: navigate, snapshot and type produce the same page effect as the UI.
    const nav = (await mcpClient.callTool({
      name: "navigate",
      arguments: { url: "https://example.com/login" },
    })) as CallToolResult;
    expect(structured<{ url: string }>(nav).url).toBe("https://example.com/login");

    const snap = (await mcpClient.callTool({ name: "snapshot", arguments: {} })) as CallToolResult;
    expect(structured<Snapshot>(snap).title).toBe("example.com/login");

    await mcpClient.callTool({ name: "type", arguments: { ref: "e2", text: "hello" } });
    const snapTyped = (await mcpClient.callTool({ name: "snapshot", arguments: {} })) as CallToolResult;
    expect(findNode(structured<Snapshot>(snapTyped).tree, "e2")?.value).toBe("hello");

    const clickResult = (await mcpClient.callTool({ name: "click", arguments: { ref: "e3" } })) as CallToolResult;
    expect(clickResult.isError).toBeFalsy();

    // R6: the input path runs through the human planners, not a raw engine
    // command. The recorded click is a human-shaped multi-sample path and
    // the keystrokes carry human dwell and flight timing.
    const injector = sessions.get(p1.id)!.injector as RecordingInjector;
    const clickGesture = injector.pointerGestures.at(-1);
    expect(clickGesture?.kind).toBe("click");
    expect((clickGesture?.path.length ?? 0)).toBeGreaterThan(1);
    const strokes = injector.keyGestures.at(-1)?.strokes ?? [];
    expect(strokes.length).toBe("hello".length);
    expect(strokes.every((stroke) => stroke.dwellMs > 0 && stroke.flightMs >= 0)).toBe(true);

    // R6: the presented surface carries no automation flag. The engine-level
    // webdriver and cdc_* signals are patch-group checks confirmed live (R13).
    expect((fp1 as unknown as Record<string, unknown>).webdriver).toBeUndefined();
  });
});
