// The MCP parity check of spec 3.3. Each tool drives a launched profile through
// the MCP server and produces the same page effect as the UI action. The server
// runs over an in-memory transport; the controller wraps the reference fake
// engine, so the test reads engine.inputEvents to confirm the humanInput flag.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { mcpToolNames, type A11yNode, type Cookie, type Snapshot, type TabInfo } from "@antidetect/contracts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createMcpServer, type ControllerResolver } from "../src/index.ts";
import { fakeController, resolverFor, singleResolver, type InProcessController } from "./fakeController.ts";

async function connectClient(controller: InProcessController): Promise<Client> {
  return connectResolver(singleResolver(controller));
}

async function connectResolver(resolver: ControllerResolver): Promise<Client> {
  const server = createMcpServer(resolver);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test-agent", version: "0.0.0" });
  await client.connect(clientTransport);
  return client;
}

function structured<T>(result: CallToolResult): T {
  return result.structuredContent as T;
}

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

async function launched(userDataDir: string): Promise<InProcessController> {
  const controller = fakeController();
  await controller.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir });
  return controller;
}

function findNode(node: A11yNode, ref: string): A11yNode | undefined {
  if (node.ref === ref) return node;
  for (const child of node.children) {
    const hit = findNode(child, ref);
    if (hit) return hit;
  }
  return undefined;
}

describe("MCP parity", () => {
  let controller: InProcessController;
  let client: Client;

  beforeEach(async () => {
    controller = await launched("/tmp/mcp-profile");
    client = await connectClient(controller);
    await client.callTool({ name: "navigate", arguments: { url: "https://example.com/start" } });
  });

  afterEach(async () => {
    await client.close();
  });

  it("lists exactly the contract tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...mcpToolNames].sort());
  });

  it("navigate loads the url and snapshot reflects it", async () => {
    const result = await client.callTool({ name: "navigate", arguments: { url: "https://example.com/login" } });
    expect(result.isError).toBeFalsy();
    expect(structured<{ url: string }>(result as CallToolResult).url).toBe("https://example.com/login");
    const snap = await client.callTool({ name: "snapshot", arguments: {} });
    expect(structured<Snapshot>(snap as CallToolResult).title).toBe("example.com/login");
  });

  it("screenshot returns a png image block", async () => {
    const result = (await client.callTool({ name: "screenshot", arguments: {} })) as CallToolResult;
    expect(result.content[0]).toMatchObject({ type: "image", mimeType: "image/png" });
  });

  it("click records one human-shaped click on the element", async () => {
    const before = controller.engine.inputEvents.length;
    const result = await client.callTool({ name: "click", arguments: { ref: "e3" } });
    expect(result.isError).toBeFalsy();
    const events = controller.engine.inputEvents;
    expect(events.length).toBe(before + 1);
    expect(events[events.length - 1]).toMatchObject({ type: "click", ref: "e3", humanInput: true });
  });

  it("double_click records two human-shaped clicks", async () => {
    const before = controller.engine.inputEvents.length;
    await client.callTool({ name: "double_click", arguments: { ref: "e3" } });
    const events = controller.engine.inputEvents;
    expect(events.length).toBe(before + 2);
    expect(events[events.length - 1]).toMatchObject({ type: "click", ref: "e3", humanInput: true });
    expect(events[events.length - 2]).toMatchObject({ type: "click", ref: "e3", humanInput: true });
  });

  it("hover records one human-shaped hover", async () => {
    await client.callTool({ name: "hover", arguments: { ref: "e4" } });
    const last = controller.engine.inputEvents.at(-1);
    expect(last).toMatchObject({ type: "hover", ref: "e4", humanInput: true });
  });

  it("type enters text into the element and snapshot shows it", async () => {
    await client.callTool({ name: "type", arguments: { ref: "e2", text: "hello" } });
    const last = controller.engine.inputEvents.at(-1);
    expect(last).toMatchObject({ type: "type", ref: "e2", text: "hello", humanInput: true });
    const snap = await client.callTool({ name: "snapshot", arguments: {} });
    const node = findNode(structured<Snapshot>(snap as CallToolResult).tree, "e2");
    expect(node?.value).toBe("hello");
  });

  it("press_key presses one key with human timing", async () => {
    await client.callTool({ name: "press_key", arguments: { ref: "e2", key: "Enter" } });
    const last = controller.engine.inputEvents.at(-1);
    expect(last).toMatchObject({ type: "press", ref: "e2", key: "Enter", humanInput: true });
  });

  it("scroll records the wheel deltas as human input", async () => {
    await client.callTool({ name: "scroll", arguments: { deltaX: 0, deltaY: 240 } });
    const last = controller.engine.inputEvents.at(-1);
    expect(last).toMatchObject({ type: "scroll", deltaX: 0, deltaY: 240, humanInput: true });
  });

  it("wait_for resolves for present text, a present ref and network idle", async () => {
    const byText = await client.callTool({ name: "wait_for", arguments: { text: "Welcome" } });
    expect(byText.isError).toBeFalsy();
    const byRef = await client.callTool({ name: "wait_for", arguments: { ref: "e3" } });
    expect(byRef.isError).toBeFalsy();
    const byIdle = await client.callTool({ name: "wait_for", arguments: { networkIdle: true } });
    expect(byIdle.isError).toBeFalsy();
  });

  it("wait_for times out for absent text", async () => {
    const result = await client.callTool({ name: "wait_for", arguments: { text: "NeverThere", timeoutMs: 100 } });
    expect(result.isError).toBe(true);
    expect((result.content as { text: string }[])[0]?.text).toContain("timed out");
  });

  it("read_console returns the navigation message", async () => {
    const result = (await client.callTool({ name: "read_console", arguments: {} })) as CallToolResult;
    const { messages } = structured<{ messages: unknown[] }>(result);
    expect(messages.length).toBeGreaterThan(0);
  });

  it("read_network returns the document request", async () => {
    const result = (await client.callTool({ name: "read_network", arguments: {} })) as CallToolResult;
    const { requests } = structured<{ requests: unknown[] }>(result);
    expect(requests.length).toBeGreaterThan(0);
  });

  it("evaluate in the main world reports the world it ran in", async () => {
    const result = (await client.callTool({
      name: "evaluate",
      arguments: { script: "window.app", world: "main" },
    })) as CallToolResult;
    expect(structured<{ world: string }>(result).world).toBe("main");
    const isolated = (await client.callTool({ name: "evaluate", arguments: { script: "1" } })) as CallToolResult;
    expect(structured<{ world: string }>(isolated).world).toBe("isolated");
  });

  it("evaluate runs script and marks the call script, not input", async () => {
    const before = controller.engine.inputEvents.length;
    const result = (await client.callTool({ name: "evaluate", arguments: { script: "1 + 1" } })) as CallToolResult;
    expect(structured<{ kind: string }>(result).kind).toBe("script");
    expect(controller.engine.evaluatedScripts).toContain("1 + 1");
    expect(controller.engine.inputEvents.length).toBe(before);
  });

  it("surfaces an engine error as an isError result", async () => {
    const result = await client.callTool({ name: "click", arguments: { ref: "missing" } });
    expect(result.isError).toBe(true);
    expect((result.content as { text: string }[])[0]?.text).toContain("no element missing");
  });
});

describe("MCP parity for uploads, cookies and profiles", () => {
  let dir: string;
  let photo: string;
  let video: string;
  let controller: InProcessController;
  let client: Client;

  beforeAll(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "antidetect-parity-")));
    photo = join(dir, "photo.png");
    video = join(dir, "clip.mp4");
    await writeFile(photo, "12345");
    await writeFile(video, "1234567890");
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    controller = await launched("/tmp/mcp-upload-profile");
    client = await connectClient(controller);
    await client.callTool({ name: "navigate", arguments: { url: "https://example.com/upload" } });
  });

  afterEach(async () => {
    await client.close();
  });

  async function valueOf(ref: string): Promise<string | undefined> {
    const snap = (await client.callTool({ name: "snapshot", arguments: {} })) as CallToolResult;
    return findNode(structured<Snapshot>(snap).tree, ref)?.value;
  }

  it("set_input_files attaches two files through a hidden multiple input", async () => {
    const result = (await client.callTool({
      name: "set_input_files",
      arguments: { ref: "e5", paths: [photo, video] },
    })) as CallToolResult;
    expect(result.isError).toBeFalsy();
    expect(structured<unknown>(result)).toEqual({
      ok: true,
      files: [
        { name: "photo.png", size: 5 },
        { name: "clip.mp4", size: 10 },
      ],
    });
    expect(controller.engine.inputEvents.at(-1)).toMatchObject({ type: "click", ref: "e5", humanInput: true });
    expect(await valueOf("e6")).toBe("photo.png, clip.mp4");
  });

  it("set_input_files answers showOpenFilePicker from the same slot", async () => {
    const result = (await client.callTool({
      name: "set_input_files",
      arguments: { ref: "e9", paths: [photo, video] },
    })) as CallToolResult;
    expect(structured<{ files: unknown[] }>(result).files).toHaveLength(2);
    expect(await valueOf("e9")).toBe("photo.png, clip.mp4");
  });

  it("set_input_files refuses two files for a single input and leaves it empty", async () => {
    const result = (await client.callTool({
      name: "set_input_files",
      arguments: { ref: "e7", paths: [photo, video] },
    })) as CallToolResult;
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^multiple_not_allowed: /);
    expect(await valueOf("e8")).toBeUndefined();
  });

  it("set_input_files reports file_chooser_not_opened and leaves no armed slot", async () => {
    const result = (await client.callTool({
      name: "set_input_files",
      arguments: { ref: "e3", paths: [photo], timeoutMs: 50 },
    })) as CallToolResult;
    expect(text(result)).toMatch(/^file_chooser_not_opened: /);
    await client.callTool({ name: "click", arguments: { ref: "e5" } });
    expect(await valueOf("e6")).toBeUndefined();
  });

  it("set_input_files and drop_files refuse a relative path before the engine", async () => {
    const before = controller.engine.inputEvents.length;
    for (const name of ["set_input_files", "drop_files"]) {
      const result = (await client.callTool({ name, arguments: { ref: "e5", paths: ["photo.png"] } })) as CallToolResult;
      expect(text(result)).toMatch(/^invalid_paths: /);
    }
    expect(controller.engine.inputEvents.length).toBe(before);
  });

  it("drop_files delivers the files to an accepting zone", async () => {
    const result = (await client.callTool({ name: "drop_files", arguments: { ref: "e10", paths: [photo] } })) as CallToolResult;
    expect(result.isError).toBeFalsy();
    expect(controller.engine.inputEvents.at(-1)).toMatchObject({ type: "drop", ref: "e10" });
    expect(await valueOf("e10")).toBe("photo.png");
  });

  it("drop_files reports drop_rejected for a refusing zone", async () => {
    const result = (await client.callTool({ name: "drop_files", arguments: { ref: "e11", paths: [photo] } })) as CallToolResult;
    expect(text(result)).toMatch(/^drop_rejected: /);
  });

  it("get_cookies returns the httpOnly cookie with every field", async () => {
    const result = (await client.callTool({
      name: "get_cookies",
      arguments: { urls: ["https://example.com/"] },
    })) as CallToolResult;
    const { cookies } = structured<{ cookies: Cookie[] }>(result);
    const sid = cookies.find((cookie) => cookie.name === "sid");
    expect(sid).toEqual({
      name: "sid",
      value: "sid-example.com",
      domain: "example.com",
      path: "/",
      expires: -1,
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    });
    expect(controller.engine.evaluatedScripts).toEqual([]);
  });

  it("routes navigate to two profiles by profile and lists them", async () => {
    const alpha = await launched("/tmp/mcp-alpha");
    const beta = await launched("/tmp/mcp-beta");
    const multi = await connectResolver(
      resolverFor([
        { id: "a1", name: "Alpha", controller: alpha, focused: true },
        { id: "b2", name: "Beta", controller: beta },
      ]),
    );
    await Promise.all([
      multi.callTool({ name: "navigate", arguments: { url: "https://alpha.test/", profile: "Alpha" } }),
      multi.callTool({ name: "navigate", arguments: { url: "https://beta.test/", profile: "b2" } }),
    ]);
    expect(alpha.engine.snapshot().url).toBe("https://alpha.test/");
    expect(beta.engine.snapshot().url).toBe("https://beta.test/");
    const unknown = (await multi.callTool({ name: "snapshot", arguments: { profile: "Gamma" } })) as CallToolResult;
    expect(text(unknown)).toMatch(/^no_such_profile: /);
    const listed = (await multi.callTool({ name: "list_profiles", arguments: {} })) as CallToolResult;
    expect(structured<{ profiles: unknown[] }>(listed).profiles).toEqual([
      { id: "a1", name: "Alpha", focused: true, launched: true, engine: "fake", cdp: null },
      { id: "b2", name: "Beta", focused: false, launched: true, engine: "fake", cdp: null },
    ]);
    await multi.close();
  });
});

describe("MCP parity for tabs", () => {
  let controller: InProcessController;
  let client: Client;

  beforeEach(async () => {
    controller = await launched("/tmp/mcp-tabs");
    client = await connectClient(controller);
    await client.callTool({ name: "navigate", arguments: { url: "https://example.com/start" } });
  });

  afterEach(async () => {
    await client.close();
  });

  async function tabs(): Promise<TabInfo[]> {
    const result = (await client.callTool({ name: "list_tabs", arguments: {} })) as CallToolResult;
    expect(result.isError).toBeFalsy();
    return structured<{ tabs: TabInfo[] }>(result).tabs;
  }

  async function openTab(args: Record<string, unknown>): Promise<TabInfo> {
    const result = (await client.callTool({ name: "new_tab", arguments: args })) as CallToolResult;
    expect(result.isError).toBeFalsy();
    return structured<{ tab: TabInfo }>(result).tab;
  }

  it("list_tabs lists the launch tab as the active tab of its window", async () => {
    const [first, ...rest] = await tabs();
    expect(rest).toEqual([]);
    expect(first).toMatchObject({ url: "https://example.com/start", active: true });
  });

  it("new_tab opens a tab in a new window by default and in the background on window false", async () => {
    const [first] = await tabs();
    const windowed = await openTab({ url: "https://example.com/windowed" });
    const background = await openTab({ url: "https://example.com/background", window: false });
    expect(windowed.windowId).not.toBe(first?.windowId);
    expect(background.active).toBe(false);
    const ids = (await tabs()).map((tab) => tab.id);
    expect(ids).toEqual(expect.arrayContaining([first?.id, windowed.id, background.id]));
    expect(new Set(ids).size).toBe(3);
  });

  it("a named tab takes the call and the default tab keeps its page", async () => {
    const other = await openTab({ url: "https://example.com/other" });
    await client.callTool({ name: "navigate", arguments: { url: "https://example.com/moved", tab: other.id } });
    const named = (await client.callTool({ name: "snapshot", arguments: { tab: other.id } })) as CallToolResult;
    expect(structured<Snapshot>(named).url).toBe("https://example.com/moved");
    const listed = await tabs();
    expect(listed.find((tab) => tab.id === other.id)?.url).toBe("https://example.com/moved");
    expect(listed.find((tab) => tab.id !== other.id)?.url).toBe("https://example.com/start");
  });

  it("close_tab removes the tab, and the only tab gives last_tab", async () => {
    const other = await openTab({});
    const closed = (await client.callTool({ name: "close_tab", arguments: { tab: other.id } })) as CallToolResult;
    expect(structured<{ ok: boolean }>(closed)).toEqual({ ok: true });
    const remaining = await tabs();
    expect(remaining.map((tab) => tab.id)).not.toContain(other.id);
    const only = remaining[0]?.id ?? "";
    const refused = (await client.callTool({ name: "close_tab", arguments: { tab: only } })) as CallToolResult;
    expect(refused.isError).toBe(true);
    expect(text(refused)).toMatch(/^last_tab: /);
  });

  it("pin_tab, unpin_tab and move_tab change the tab strip and answer the tab after the change", async () => {
    const [first] = await tabs();
    const background = await openTab({ url: "https://example.com/background", window: false });
    const call = async (name: string, args: Record<string, unknown>): Promise<TabInfo> => {
      const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
      expect(result.isError, text(result)).toBeFalsy();
      return structured<{ tab: TabInfo }>(result).tab;
    };
    expect(await call("pin_tab", { tab: background.id })).toMatchObject({ id: background.id, pinned: true, index: 0 });
    expect((await tabs()).find((tab) => tab.id === first?.id)).toMatchObject({ pinned: false, index: 1 });
    expect(await call("unpin_tab", { tab: background.id })).toMatchObject({ pinned: false, index: 0 });
    expect(await call("move_tab", { tab: background.id, index: 9 })).toMatchObject({ index: 1 });
    const moved = await call("move_tab", { tab: background.id, window: "new" });
    expect(moved).toMatchObject({ id: background.id, url: "https://example.com/background", active: true, index: 0 });
    expect(moved.windowId).not.toBe(first?.windowId);
    const back = await call("move_tab", { tab: background.id, window: first?.windowId });
    expect(back).toMatchObject({ windowId: first?.windowId, active: false, index: 1 });
    const missing = (await client.callTool({ name: "move_tab", arguments: { tab: background.id, window: "window-99" } })) as CallToolResult;
    expect(text(missing)).toMatch(/^no_such_window: /);
  });

  it("an unknown tab gives no_such_tab on a tab-scoped tool and on close_tab", async () => {
    for (const [name, args] of [
      ["snapshot", {}],
      ["navigate", { url: "https://example.com/x" }],
      ["close_tab", {}],
      ["pin_tab", {}],
      ["unpin_tab", {}],
      ["move_tab", { index: 0 }],
    ] as const) {
      const result = (await client.callTool({ name, arguments: { ...args, tab: "no-such-tab" } })) as CallToolResult;
      expect(result.isError, name).toBe(true);
      expect(text(result), name).toMatch(/^no_such_tab: /);
    }
  });
});
