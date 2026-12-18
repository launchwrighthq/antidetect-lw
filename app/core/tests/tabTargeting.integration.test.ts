// Tab targeting through the running core and its MCP server on the reference
// fake engine (agent-control spec 2.13, D15 to D17). Rows: the core halves of
// R28 to R33.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Snapshot, TabInfo } from "@antidetect/contracts";
import { EngineInputInjector } from "@antidetect/engine-host";
import type { InjectorFactory, ProfileSummary } from "../src/index.ts";
import { AGENTS_ALLOWED, postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

interface Held {
  tab: string | undefined;
  release: Promise<void>;
  log: string[];
}

// A pointer gesture on held.tab logs its start and waits for held.release.
function holdingInjectors(held: Held): InjectorFactory {
  return (client, options) => {
    const inner = new EngineInputInjector(client, options);
    return {
      platform: inner.platform,
      async pointer(gesture, tab) {
        if (tab !== undefined && tab === held.tab) {
          held.log.push(`gesture start ${tab}`);
          await held.release;
        }
        await inner.pointer(gesture, tab);
      },
      keys: (gesture, tab) => inner.keys(gesture, tab),
      scroll: (gesture, tab) => inner.scroll(gesture, tab),
      touch: (gesture, tab) => inner.touch(gesture, tab),
    };
  };
}

function output<T>(result: CallToolResult): T {
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  return result.structuredContent as T;
}

function errorText(result: CallToolResult): string {
  expect(result.isError).toBe(true);
  const first = result.content[0];
  return first?.type === "text" ? first.text : "";
}

async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("tab targeting through the core", () => {
  let dir: string;
  let harness: CoreHarness;
  let mcp: Client;
  let profile: ProfileSummary;
  let releaseHeld: () => void = () => {};
  const held: Held = { tab: undefined, release: Promise.resolve(), log: [] };

  async function call(name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
    return (await mcp.callTool({ name, arguments: { ...args, profile: profile.id } })) as CallToolResult;
  }

  async function newTab(url: string, window = true): Promise<TabInfo> {
    return output<{ tab: TabInfo }>(await call("new_tab", { url, window })).tab;
  }

  async function tabs(): Promise<TabInfo[]> {
    return output<{ tabs: TabInfo[] }>(await call("list_tabs")).tabs;
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-tabs-"));
    held.tab = undefined;
    held.log.length = 0;
    held.release = new Promise<void>((resolve) => (releaseHeld = resolve));
    harness = await startCoreHarness(dir, holdingInjectors(held));
    mcp = new Client({ name: "tab-targeting-test", version: "0.0.0" });
    const address = harness.addresses.mcp!;
    await mcp.connect(new StreamableHTTPClientTransport(new URL(`http://${address.host}:${address.port}/mcp`)));
    profile = await postJson<ProfileSummary>(harness.base, "/api/profiles", { name: "Tabs", deviceProfileId: "dev-desktop", options: AGENTS_ALLOWED });
    await postJson(harness.base, `/api/profiles/${profile.id}/launch`);
  });

  afterEach(async () => {
    releaseHeld();
    await mcp.close();
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("returns the id of a new tab, and list_tabs shows it", async () => {
    const tab = await newTab("https://example.com/second");
    expect(tab.id).toMatch(/\S/);
    expect(tab.url).toBe("https://example.com/second");
    expect((await tabs()).map((info) => info.id)).toContain(tab.id);
  });

  it("navigates two tabs at the same time, and each snapshot shows its own URL", async () => {
    const first = await newTab("about:blank");
    const second = await newTab("about:blank");
    const navigated = await Promise.all([
      call("navigate", { url: "https://example.com/one", tab: first.id }),
      call("navigate", { url: "https://example.com/two", tab: second.id }),
    ]);
    for (const result of navigated) output(result);

    expect(output<Snapshot>(await call("snapshot", { tab: first.id })).url).toBe("https://example.com/one");
    expect(output<Snapshot>(await call("snapshot", { tab: second.id })).url).toBe("https://example.com/two");
  });

  it("runs a call on one tab while a gesture holds another tab", async () => {
    const busy = await newTab("https://example.com/busy");
    const free = await newTab("https://example.com/free");
    held.tab = busy.id;

    const click = call("click_at", { x: 40, y: 40, tab: busy.id });
    await until(() => held.log.includes(`gesture start ${busy.id}`), "the held gesture");
    output(await call("navigate", { url: "https://example.com/moved", tab: free.id }));
    expect(output<Snapshot>(await call("snapshot", { tab: free.id })).url).toBe("https://example.com/moved");

    releaseHeld();
    output(await click);
  });

  it("sends click_at to the named background tab, which then becomes active", async () => {
    const background = await newTab("https://example.com/background", false);
    expect((await tabs()).find((info) => info.id === background.id)?.active).toBe(false);

    output(await call("click_at", { x: 40, y: 40, tab: background.id }));
    expect((await tabs()).find((info) => info.id === background.id)?.active).toBe(true);
  });

  it("keeps frames, network capture and dialogs on the named tab", async () => {
    const [first] = await tabs();
    const tab = await newTab("about:blank", false);
    output(await call("start_network_capture", { tab: tab.id }));
    output(await call("navigate", { url: "https://example.com/frames", tab: tab.id }));
    output(await call("navigate", { url: "https://example.com/other" }));

    const frames = output<{ frames: { url: string }[] }>(await call("list_frames", { tab: tab.id })).frames;
    expect(frames).toHaveLength(3);
    expect(output<{ frames: unknown[] }>(await call("list_frames")).frames).toHaveLength(1);
    const captured = output<{ requests: { url: string }[] }>(await call("read_captured_requests", { tab: tab.id })).requests;
    expect(captured.map((request) => request.url)).toContain("https://example.com/frames");
    expect(captured.map((request) => request.url)).not.toContain("https://example.com/other");
    expect(errorText(await call("read_captured_requests"))).toMatch(/^capture_not_started: /);

    output(await call("navigate", { url: "https://example.com/form", tab: tab.id }));
    output(await call("set_dialog_policy", { action: "dismiss", minDelayMs: 0, maxDelayMs: 0, tab: tab.id }));
    const button = output<Snapshot>(await call("snapshot", { tab: tab.id })).elements.find((element) => element.ref === `${tab.id}:e12`);
    output(await call("click_at", { x: button!.box.x + 10, y: button!.box.y + 10, tab: tab.id }));
    const dialogs = output<{ dialogs: { outcome: string }[] }>(await call("read_dialogs", { tab: tab.id })).dialogs;
    expect(dialogs.map((dialog) => dialog.outcome)).toEqual(["dismissed"]);
    expect(output<{ dialogs: unknown[] }>(await call("read_dialogs", { tab: first!.id })).dialogs).toEqual([]);
  });

  it("refuses close_tab on the only tab with last_tab", async () => {
    const [only] = await tabs();
    expect(errorText(await call("close_tab", { tab: only!.id }))).toMatch(/^last_tab: /);
  });

  it("refuses an unknown tab with no_such_tab, over MCP and over HTTP", async () => {
    expect(errorText(await call("snapshot", { tab: "tab-999" }))).toMatch(/^no_such_tab: /);
    expect(errorText(await call("close_tab", { tab: "tab-999" }))).toMatch(/^no_such_tab: /);

    const response = await fetch(`${harness.base}/api/profiles/${profile.id}/tools/navigate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://example.com/", tab: "tab-999" }),
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "no_such_tab" });
  });
});
