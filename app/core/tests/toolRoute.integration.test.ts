// The HTTP tool route of python-client spec 2.3 (D2, R1) on the reference fake
// engine. Each tool answers over HTTP with the MCP result, each error row of the
// 2.3 table has a test, and an HTTP call and an MCP call on one profile queue
// behind each other because the core builds one dispatcher for both.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { BACKUP_TOOL_NAMES, EXTENSION_TOOL_NAMES, mcpToolNames, PROFILE_LIFECYCLE_TOOL_NAMES, PROXY_TOOL_NAMES } from "@antidetect/contracts";
import { EngineInputInjector } from "@antidetect/engine-host";
import type { InjectorFactory, ProfileSummary } from "../src/index.ts";
import { AGENTS_ALLOWED, postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

interface RouteAnswer {
  status: number;
  body: unknown;
}

interface Gate {
  promise: Promise<void>;
  open(): void;
}

function gate(): Gate {
  let open: () => void = () => {};
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}

// Each pointer gesture logs its start, waits for the gate and logs its end.
function gatedInjectors(log: string[], held: Gate): InjectorFactory {
  return (client, options) => {
    const inner = new EngineInputInjector(client, options);
    return {
      platform: inner.platform,
      async pointer(gesture, tab) {
        log.push("gesture start");
        await held.promise;
        await inner.pointer(gesture, tab);
        log.push("gesture end");
      },
      keys: (gesture, tab) => inner.keys(gesture, tab),
      scroll: (gesture, tab) => inner.scroll(gesture, tab),
      touch: (gesture, tab) => inner.touch(gesture, tab),
    };
  };
}

function mcpOutput(result: CallToolResult): unknown {
  if (result.structuredContent !== undefined) return result.structuredContent;
  const first = result.content[0];
  if (first?.type === "image") return { pngBase64: first.data };
  throw new Error(`no JSON and no image in ${JSON.stringify(result)}`);
}

function mcpText(result: CallToolResult): string {
  const first = result.content[0];
  return first?.type === "text" ? first.text : "";
}

// Arguments, or a function of the earlier answers of the same profile, for a
// step that needs an id one of them returned.
type StepArgs = Record<string, unknown> | ((earlier: Map<string, unknown>) => Record<string, unknown>);

function argsOf(step: StepArgs, earlier: Map<string, unknown>): Record<string, unknown> {
  return typeof step === "function" ? step(earlier) : step;
}

// Capture, frame and dialog entries carry wall-clock times, so the parity
// check compares them without those fields.
function withoutTimes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutTimes);
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value).filter(([key]) => !/(At|timestamp)$/.test(key));
  return Object.fromEntries(entries.map(([key, inner]) => [key, withoutTimes(inner)]));
}

function field(earlier: Map<string, unknown>, toolName: string, pick: (answer: never) => unknown): unknown {
  const answer = earlier.get(toolName);
  if (answer === undefined) throw new Error(`no earlier ${toolName} answer`);
  return pick(answer as never);
}

// One expiry inside the 400-day cap for both profiles, so their exports are equal.
const COOKIE_FILE = JSON.stringify([
  {
    name: "sid",
    value: "f1",
    domain: ".files.example",
    path: "/",
    secure: true,
    httpOnly: true,
    expirationDate: Math.floor(Date.now() / 1000) + 30 * 86_400,
  },
]);

// The browser-client tools (spec 2.2 to 2.7) on the fake engine /form and
// /frames pages, in the order a mail signup flow uses them.
const BROWSER_CLIENT_STEPS: Array<[string, StepArgs]> = [
  ["navigate", { url: "https://app.example.com/form", waitUntil: "load" }],
  ["load_state", {}],
  ["wait_for_load_state", { state: "domcontentloaded", timeoutMs: 2000 }],
  ["start_network_capture", { urls: ["*/api/*"] }],
  ["arm_response_wait", { url: "*/api/register*", method: "POST" }],
  ["locator_fill", { selector: "label=Email", text: "anna@example.com" }],
  ["locator_type", { selector: "label=Password", text: "pw" }],
  ["locator_press", { selector: "label=Password", key: "Tab" }],
  ["locator_focus", { selector: "label=Email" }],
  ["keyboard_insert_text", { text: "Tab" }],
  ["locator_blur", { selector: "label=Email" }],
  ["locator_check", { selector: 'role=checkbox[name="I agree"]' }],
  ["locator_uncheck", { selector: "label=Send me news" }],
  ["locator_select_option", { selector: "label=Country", value: "it" }],
  ["locator_click", { selector: 'role=button[name="Register"]' }],
  ["response_wait_outcome", (earlier) => ({ waitId: field(earlier, "arm_response_wait", (a: { waitId: string }) => a.waitId), text: true })],
  ["read_captured_requests", { urls: ["*/api/register"] }],
  [
    "read_response_body",
    (earlier) => ({ requestId: field(earlier, "read_captured_requests", (a: { requests: Array<{ requestId: string }> }) => a.requests.at(-1)!.requestId) }),
  ],
  ["stop_network_capture", {}],
  ["locator_wait_for", { selector: "label=Email", state: "visible" }],
  ["locator_query", { selector: "label=Email", attribute: "type" }],
  ["locator_evaluate", { selector: "label=Email", script: "(el, arg) => el.value + arg", arg: "!" }],
  ["locator_screenshot", { selector: "label=Email" }],
  ["locator_hover", { selector: "text=Shadow action" }],
  ["locator_dblclick", { selector: "text=Shadow action" }],
  ["locator_hold", { selector: "text=Shadow action", durationMs: 50 }],
  ["locator_scroll_into_view", { selector: "text=Far button" }],
  ["wait_for_function", { expression: "1 + 1", timeoutMs: 2000 }],
  ["page_content", {}],
  ["locator_drag_to", { selector: 'role=slider[name="Slide to verify"]', deltaX: 120 }],
  ["mouse_drag", { fromX: 20, fromY: 20, toX: 60, toY: 20 }],
  ["mouse_press", { x: 20, y: 20, durationMs: 120000 }],
  ["mouse_down", { x: 20, y: 20 }],
  ["mouse_up", { x: 60, y: 20, button: "left" }],
  ["set_dialog_policy", { action: "dismiss", minDelayMs: 0, maxDelayMs: 0 }],
  ["locator_click", { selector: "text=Show alert" }],
  ["read_dialogs", {}],
  ["keyboard_press", { key: "Tab" }],
  ["keyboard_down", { key: "Shift" }],
  ["keyboard_up", { key: "Shift" }],
  ["keyboard_type", { text: "x" }],
  ["set_cookies", { cookies: [{ name: "sid", value: "s1", domain: "app.example.com", path: "/", httpOnly: true }] }],
  ["clear_cookies", { name: "sid" }],
  ["frame_events", {}],
  ["navigate", { url: "https://app.example.com/form" }],
  ["locator_click", { selector: 'role=link[name="Next page"]' }],
  ["wait_for_url", { url: "*/done", state: "load", timeoutMs: 2000 }],
  ["go_back", {}],
  ["go_forward", { waitUntil: "domcontentloaded" }],
  ["reload", { waitUntil: "commit" }],
  ["navigate", { url: "https://shop.example.com/frames" }],
  ["list_frames", {}],
];

async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

// A real core, engine host and fake engine per test: on a heavily loaded machine
// one call took more than 5 s.
describe("POST /api/profiles/:id/tools/:name", { timeout: 30_000 }, () => {
  let dir: string;
  let harness: CoreHarness;
  let mcp: Client;
  const log: string[] = [];
  let held: Gate;

  async function start(injectors?: InjectorFactory): Promise<void> {
    harness = await startCoreHarness(dir, injectors);
    mcp = new Client({ name: "tool-route-test", version: "0.0.0" });
    const address = harness.addresses.mcp!;
    await mcp.connect(new StreamableHTTPClientTransport(new URL(`http://${address.host}:${address.port}/mcp`)));
  }

  async function launched(name: string, deviceProfileId = "dev-desktop"): Promise<ProfileSummary> {
    const profile = await postJson<ProfileSummary>(harness.base, "/api/profiles", { name, deviceProfileId, options: AGENTS_ALLOWED });
    await postJson(harness.base, `/api/profiles/${profile.id}/launch`);
    return profile;
  }

  async function tool(profileId: string, name: string, body: unknown = {}): Promise<RouteAnswer> {
    const response = await fetch(`${harness.base}/api/profiles/${profileId}/tools/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  async function overMcp(profileId: string, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    return (await mcp.callTool({ name, arguments: { ...args, profile: profileId } })) as CallToolResult;
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-tool-route-"));
    log.length = 0;
    held = gate();
  });

  afterEach(async () => {
    held.open();
    await mcp.close();
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("answers extension_automation_off with 422 for an extension tool on a profile with the switch off (extension-automation D2)", async () => {
    await start();
    const profile = await launched("Switch off");
    const id = "abcdefghijklmnopabcdefghijklmnop";
    for (const [name, args] of [
      ["click_extension_action", { extension: id }],
      ["open_extension_page", { extension: id }],
      ["read_extension_prompts", {}],
      ["evaluate_extension_background", { extension: id, script: "1" }],
    ] as const) {
      const http = await tool(profile.id, name, args);
      expect([name, http.status, (http.body as { code?: string }).code]).toEqual([name, 422, "extension_automation_off"]);
      const viaMcp = await overMcp(profile.id, name, args);
      const first = viaMcp.content[0];
      expect(viaMcp.isError).toBe(true);
      expect(first?.type === "text" ? first.text : "").toMatch(/^extension_automation_off: /);
    }
  });

  it("answers every tool with the result MCP gives for the same call", async () => {
    await start();
    const photo = join(dir, "photo.png");
    await writeFile(photo, "12345");
    const viaMcp = await launched("Via-MCP");
    const viaHttp = await launched("Via-HTTP");
    const steps: Array<[string, StepArgs]> = [
      ["navigate", { url: "https://example.com/upload" }],
      ["locator_set_input_files", { selector: "text=Add photos", paths: [photo] }],
      ["snapshot", {}],
      ["screenshot", {}],
      ["click", { ref: "e3" }],
      ["double_click", { ref: "e3" }],
      ["hover", { ref: "e4" }],
      ["type", { ref: "e2", text: "hello" }],
      ["press_key", { ref: "e2", key: "Tab" }],
      ["scroll", { deltaX: 0, deltaY: 120 }],
      ["mouse_move", { x: 40, y: 40 }],
      ["click_at", { x: 60, y: 130 }],
      ["double_click_at", { x: 60, y: 130, modifiers: ["Shift"] }],
      ["wait_for", { ref: "e1" }],
      ["evaluate", { script: "1 + 1" }],
      ["set_input_files", { ref: "e5", paths: [photo] }],
      ["drop_files", { ref: "e10", paths: [photo] }],
      ["get_cookies", { urls: ["https://example.com/"] }],
      ["read_console", {}],
      ["list_profiles", {}],
      ...BROWSER_CLIENT_STEPS,
      ["import_cookies", { text: COOKIE_FILE }],
      ["export_cookies", { format: "netscape", domains: ["files.example"] }],
    ];
    const tabTools = ["new_tab", "list_tabs", "close_tab", "pin_tab", "unpin_tab", "move_tab"];
    // A desktop profile has no touch screen: the phone test below covers them.
    const touchTools = ["touch_pinch", "touch_rotate"];
    // The harness core has no solver service: tests/solverRoutes.tools.test.ts covers them.
    const captchaTools = ["captcha_state", "solve_captcha"];
    // The harness core has no profile lifecycle port: tests/mcpProfileLifecycle.test.ts covers them.
    // tests/mcpBackupTools.test.ts covers the backup tools.
    // tests/proxyRules/ruleRouting.integration.test.ts covers the proxy tools.
    // The harness profiles have the extension switch off: the test below, tests/extensionLifecycle.test.ts
    // and the MCP extension tool tests cover them.
    const covered = new Set([
      ...EXTENSION_TOOL_NAMES,
      ...steps.map(([name]) => name),
      ...tabTools,
      ...touchTools,
      ...captchaTools,
      ...PROFILE_LIFECYCLE_TOOL_NAMES,
      ...BACKUP_TOOL_NAMES,
      ...PROXY_TOOL_NAMES,
      "read_network",
      // The download records carry a fresh id and times per run, like read_network.
      // The client daemon suites drive the download tools over HTTP.
      ...["read_downloads", "start_download", "save_download", "wait_for_download", "read_download_body", "cancel_download"],
    ]);
    expect(covered).toEqual(new Set(mcpToolNames));

    const earlier = { mcp: new Map<string, unknown>(), http: new Map<string, unknown>() };
    for (const [name, step] of steps) {
      const mcpResult = await overMcp(viaMcp.id, name, argsOf(step, earlier.mcp));
      expect(mcpResult.isError, `${name}: ${mcpText(mcpResult)}`).toBeFalsy();
      const answer = await tool(viaHttp.id, name, argsOf(step, earlier.http));
      expect(answer.status, `${name}: ${JSON.stringify(answer.body)}`).toBe(200);
      expect(withoutTimes(answer.body), name).toEqual(withoutTimes(mcpOutput(mcpResult)));
      earlier.mcp.set(name, mcpOutput(mcpResult));
      earlier.http.set(name, answer.body);
    }
    expect(Object.keys((await tool(viaHttp.id, "screenshot")).body as object)).toEqual(["pngBase64"]);

    // Network entries carry their own timings, so the shape is compared.
    const network = (await tool(viaHttp.id, "read_network")).body as { requests: Array<{ url: string }> };
    const mcpNetwork = mcpOutput(await overMcp(viaMcp.id, "read_network", {})) as { requests: Array<{ url: string }> };
    expect(network.requests.map((request) => request.url)).toEqual(mcpNetwork.requests.map((request) => request.url));

    // Each profile runs its own engine, so the tab ids are compared per side.
    const mcpTab = mcpOutput(await overMcp(viaMcp.id, "new_tab", { url: "https://example.com/second" })) as { tab: { id: string } };
    const httpTab = await tool(viaHttp.id, "new_tab", { url: "https://example.com/second" });
    expect(httpTab.status).toBe(200);
    expect(httpTab.body).toEqual(mcpTab);
    expect((await tool(viaHttp.id, "list_tabs")).body).toEqual(mcpOutput(await overMcp(viaMcp.id, "list_tabs", {})));
    const launchWindow = ((await tool(viaHttp.id, "list_tabs")).body as { tabs: { windowId: string }[] }).tabs[0]?.windowId;
    const tabSteps: [string, Record<string, unknown>][] = [
      ["pin_tab", {}],
      ["unpin_tab", {}],
      ["move_tab", { window: launchWindow, index: 0 }],
      ["move_tab", { index: 5 }],
      ["move_tab", { window: "new" }],
    ];
    for (const [name, args] of tabSteps) {
      const overMcpAnswer = mcpOutput(await overMcp(viaMcp.id, name, { ...args, tab: mcpTab.tab.id }));
      const overHttpAnswer = await tool(viaHttp.id, name, { ...args, tab: mcpTab.tab.id });
      expect(overHttpAnswer, name).toEqual({ status: 200, body: overMcpAnswer });
    }
    expect(await tool(viaHttp.id, "move_tab", { tab: mcpTab.tab.id, window: launchWindow })).toMatchObject({
      status: 200,
      body: { tab: { id: mcpTab.tab.id, windowId: launchWindow, active: false, pinned: false, index: 1 } },
    });
    expect(await tool(viaHttp.id, "move_tab", { tab: mcpTab.tab.id })).toMatchObject({ status: 400, body: { code: "invalid_argument" } });
    expect(await tool(viaHttp.id, "move_tab", { tab: mcpTab.tab.id, window: "window-99" })).toMatchObject({
      status: 422,
      body: { code: "no_such_window" },
    });
    const closedOverMcp = mcpOutput(await overMcp(viaMcp.id, "close_tab", { tab: mcpTab.tab.id }));
    const closedOverHttp = await tool(viaHttp.id, "close_tab", { tab: (httpTab.body as { tab: { id: string } }).tab.id });
    expect(closedOverHttp).toEqual({ status: 200, body: closedOverMcp });
  });

  it("answers 404 unknown_tool for a name no handler serves", async () => {
    await start();
    const profile = await launched("Unknown-Tool");
    const answer = await tool(profile.id, "frobnicate");
    expect(answer).toEqual({ status: 404, body: { code: "unknown_tool", message: "unknown tool frobnicate" } });
  });

  it("answers 404 no_such_profile for an id the store does not hold", async () => {
    await start();
    const answer = await tool("no-such-id", "snapshot");
    expect(answer.status).toBe(404);
    expect(answer.body).toMatchObject({ code: "no_such_profile" });
  });

  it("answers 409 not_launched for a profile that exists but does not run", async () => {
    await start();
    const idle = await postJson<ProfileSummary>(harness.base, "/api/profiles", { name: "Idle", deviceProfileId: "dev-desktop" });
    const answer = await tool(idle.id, "snapshot");
    expect(answer.status).toBe(409);
    expect(answer.body).toMatchObject({ code: "not_launched" });
  });

  it("answers 400 invalid_argument for a wrong argument, a profile in the body and a malformed body", async () => {
    await start();
    const profile = await launched("Bad-Args");
    expect(await tool(profile.id, "navigate", { url: 5 })).toEqual({
      status: 400,
      body: { code: "invalid_argument", message: "url must be a string" },
    });
    // MCP keeps the bare message for the same argument.
    expect(mcpText(await overMcp(profile.id, "navigate", { url: 5 }))).toBe("url must be a string");

    const other = await launched("Other");
    const redirected = await tool(profile.id, "snapshot", { profile: other.id });
    expect(redirected.status).toBe(400);
    expect(redirected.body).toMatchObject({ code: "invalid_argument" });

    const malformed = await tool(profile.id, "snapshot", "{not json");
    expect(malformed.status).toBe(400);
    expect(malformed.body).toMatchObject({ code: "invalid_argument" });

    // An unknown tag name in the list_profiles filter (profile-organisation spec 2.11).
    const unknownTag = 'no tag "no-such-tag"; pass a tag id or an exact tag name';
    expect(await tool(profile.id, "list_profiles", { tag: "no-such-tag" })).toEqual({
      status: 400,
      body: { code: "invalid_argument", message: unknownTag },
    });
    expect(mcpText(await overMcp(profile.id, "list_profiles", { tag: "no-such-tag" }))).toBe(`invalid_argument: ${unknownTag}`);
  });

  it("answers 422 with the stable engine code", async () => {
    await start();
    const desktop = await launched("Desktop");
    const phone = await launched("Phone", "dev-mobile");
    await tool(desktop.id, "navigate", { url: "https://example.com/" });

    const missing = await tool(desktop.id, "screenshot", { ref: "e999" });
    expect(missing.status).toBe(422);
    expect(missing.body).toMatchObject({ code: "no_such_ref" });
    expect(mcpText(await overMcp(desktop.id, "screenshot", { ref: "e999" }))).toMatch(/^no_such_ref: /);

    const unclickable = await tool(desktop.id, "click", { ref: "e999" });
    expect(unclickable.status).toBe(422);
    expect(unclickable.body).toMatchObject({ code: "no_such_ref" });

    const outside = await tool(desktop.id, "click_at", { x: -10, y: 10 });
    expect(outside.status).toBe(422);
    expect(outside.body).toMatchObject({ code: "out_of_viewport" });

    const noCapture = await tool(desktop.id, "stop_network_capture");
    expect(noCapture.status).toBe(422);
    expect(noCapture.body).toMatchObject({ code: "capture_not_started" });
    const noFrame = await tool(desktop.id, "locator_query", { selector: "body", frameId: "f999" });
    expect(noFrame.status).toBe(422);
    expect(noFrame.body).toMatchObject({ code: "no_such_frame" });

    const touch = await tool(phone.id, "hover", { ref: "e3" });
    expect(touch.status).toBe(422);
    expect(touch.body).toMatchObject({ code: "hover_not_supported_on_touch" });

    // A fresh tab has no back entry (agent-input-gaps spec 2.4).
    const noBack = await tool(phone.id, "go_back");
    expect(noBack.status).toBe(422);
    expect(noBack.body).toMatchObject({ code: "no_history" });
  });

  it("answers the touch tools on a phone as MCP does, and 422 for the phase 2 codes (agent-input-gaps spec 2.8 to 2.14)", async () => {
    await start();
    const desktop = await launched("Desktop-Held");
    const phones = [await launched("Phone-Http", "dev-mobile"), await launched("Phone-Mcp", "dev-mobile")];
    for (const profile of [desktop, ...phones]) await tool(profile.id, "navigate", { url: "https://example.com/" });
    for (const [name, args] of [
      ["touch_pinch", { x: 180, y: 300, scale: 2 }],
      ["touch_rotate", { x: 180, y: 300, degrees: -90, durationMs: 300 }],
    ] as const) {
      const answer = await tool(phones[0]!.id, name, args);
      expect(answer, name).toEqual({ status: 200, body: mcpOutput(await overMcp(phones[1]!.id, name, args)) });
    }

    const codes: Array<[string, Record<string, unknown>, string]> = [
      ["mouse_up", {}, "button_not_held"],
      ["keyboard_up", { key: "Shift" }, "key_not_held"],
      ["keyboard_insert_text", { text: "x" }, "text_input_unavailable"],
      ["touch_pinch", { x: 100, y: 100, scale: 2 }, "touch_unavailable"],
      ["mouse_down", { x: -5, y: 10 }, "out_of_viewport"],
    ];
    for (const [name, args, code] of codes) {
      const answer = await tool(desktop.id, name, args);
      expect([name, answer.status, (answer.body as { code: string }).code]).toEqual([name, 422, code]);
    }
    expect((await tool(desktop.id, "mouse_down")).status).toBe(200);
    expect(await tool(desktop.id, "mouse_down")).toMatchObject({ status: 422, body: { code: "button_held" } });
    expect((await tool(desktop.id, "keyboard_down", { key: "a" })).status).toBe(200);
    expect(mcpText(await overMcp(desktop.id, "keyboard_down", { key: "a" }))).toMatch(/^key_held: /);
    expect(await tool(desktop.id, "touch_rotate", { x: 1, y: 1, degrees: 400 })).toEqual({
      status: 400,
      body: { code: "invalid_argument", message: "degrees must be -360 to 360; got 400" },
    });
  });

  it("answers 400 invalid_argument for modifiers on a touch profile and a hold under 1 ms (spec 2.2, A2)", async () => {
    await start();
    const phone = await launched("Phone-Mods", "dev-mobile");
    await tool(phone.id, "navigate", { url: "https://example.com/" });
    const tap = await tool(phone.id, "click_at", { x: 40, y: 40, modifiers: ["Control"] });
    expect(tap.status).toBe(400);
    expect(tap.body).toMatchObject({ code: "invalid_argument" });
    expect(mcpText(await overMcp(phone.id, "double_click_at", { x: 40, y: 40, modifiers: ["Shift"] }))).toMatch(/^invalid_argument: /);
    expect((await tool(phone.id, "click_at", { x: 40, y: 40, modifiers: [] })).status).toBe(200);
    const short = await tool(phone.id, "mouse_press", { x: 40, y: 40, durationMs: 0 });
    expect(short).toEqual({ status: 400, body: { code: "invalid_argument", message: "durationMs must be a number of 1 or more; got 0" } });
  });

  it("passes a 120000 ms hold to the engine unclamped through the HTTP route (amendment A2)", async () => {
    const holds: number[] = [];
    await start((client, options) => {
      const inner = new EngineInputInjector(client, options);
      return {
        platform: inner.platform,
        async pointer(gesture, tab) {
          if (gesture.kind === "drag") holds.push(gesture.path.at(-1)!.offsetMs);
          await inner.pointer(gesture, tab);
        },
        keys: (gesture, tab) => inner.keys(gesture, tab),
        scroll: (gesture, tab) => inner.scroll(gesture, tab),
        touch: (gesture, tab) => inner.touch(gesture, tab),
      };
    });
    const profile = await launched("Long-Hold");
    await tool(profile.id, "navigate", { url: "https://example.com/" });
    expect(await tool(profile.id, "mouse_press", { x: 40, y: 135, durationMs: 120000 })).toEqual({ status: 200, body: { ok: true } });
    expect(holds).toEqual([120000]);
  });

  it("answers 408 timeout for a wait that runs out", async () => {
    await start();
    const profile = await launched("Times-Out");
    await tool(profile.id, "navigate", { url: "https://example.com/" });
    const answer = await tool(profile.id, "wait_for", { text: "never on the page", timeoutMs: 50 });
    expect(answer).toEqual({ status: 408, body: { code: "timeout", message: "wait_for: timed out after 50ms" } });
    const locator = await tool(profile.id, "locator_click", { selector: "#never-on-the-page", timeoutMs: 50 });
    expect(locator.status).toBe(408);
    expect(locator.body).toMatchObject({ code: "timeout" });
    const url = await tool(profile.id, "wait_for_url", { url: "https://never.test/*", timeoutMs: 50 });
    expect(url.status).toBe(408);
    expect(mcpText(await overMcp(profile.id, "wait_for_url", { url: "https://never.test/*", timeoutMs: 50 }))).toMatch(/^timeout: /);
  });

  it("runs an HTTP call and an MCP call on one profile one after the other", async () => {
    await start(gatedInjectors(log, held));
    const profile = await launched("Shared-Queue");
    await tool(profile.id, "navigate", { url: "https://example.com/" });

    const click = tool(profile.id, "click", { ref: "e3" }).then((answer) => {
      log.push("http click done");
      return answer;
    });
    await until(() => log.includes("gesture start"), "the HTTP click gesture");
    const navigate = overMcp(profile.id, "navigate", { url: "https://example.com/next" }).then((result) => {
      log.push("mcp navigate done");
      return result;
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(log).toEqual(["gesture start"]);

    held.open();
    const [clickAnswer, navigateResult] = await Promise.all([click, navigate]);
    expect(clickAnswer.status).toBe(200);
    expect(navigateResult.isError).toBeFalsy();
    expect(log.slice(0, 2)).toEqual(["gesture start", "gesture end"]);
    expect(log.indexOf("mcp navigate done")).toBeGreaterThan(log.indexOf("gesture end"));
  });
});
