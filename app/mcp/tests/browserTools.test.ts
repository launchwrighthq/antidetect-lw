// The capture, page state, cookie, dialog and keyboard tools of browser-client
// spec 2.2 to 2.7 against a scripted controller: the engine call each tool
// sends, the result it returns, and the coded timeout of each wait (D11).

import { describe, expect, it, vi } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { CapturedRequest, LoadState } from "@antidetect/contracts";
import { createToolDispatcher, ToolError } from "../src/index.ts";
import { singleResolver } from "./fakeController.ts";
import { actionCalls, DEFAULT_TAB, scriptedController, type ScriptedController } from "./scriptedController.ts";

const OK = { ok: true } as const;

function run(controller: ScriptedController, name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
  return createToolDispatcher(singleResolver(controller)).run(name, args);
}

function call(controller: ScriptedController, name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
  return createToolDispatcher(singleResolver(controller)).call(name, args);
}

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

const request: CapturedRequest = {
  requestId: "r1",
  seq: 3,
  state: "complete",
  method: "POST",
  url: "https://app.example.com/api/register",
  redirects: [],
  resourceType: "fetch",
  source: "document",
  requestHeaders: [{ name: "x-api-key", value: "test-key" }],
  status: 200,
  bodyState: "complete",
  bodySize: 11,
  startedAt: 1,
};

const loadState = (url: string, navigationCount = 1): LoadState => ({ navigationCount, url, phase: "load", idle: true });

describe("network capture tools", () => {
  it("start, read, body and stop map to one engine call each", async () => {
    const controller = scriptedController({
      startNetworkCapture: () => ({ startedAt: 42 }),
      readCapturedRequests: () => ({ requests: [request], cursor: 3, truncated: false, capturing: true }),
      readResponseBody: () => ({ requestId: "r1", bodyState: "complete", offset: 0, size: 11, totalSize: 11, dataBase64: Buffer.from('{"ok":true}').toString("base64"), eof: true }),
      stopNetworkCapture: () => OK,
    });
    expect((await run(controller, "start_network_capture", { urls: ["*/api/*"], sources: ["document"], rawHeaders: true })).structuredContent).toEqual({ startedAt: 42 });
    expect((await run(controller, "read_captured_requests", { since: 0, limit: 10 })).structuredContent).toMatchObject({ cursor: 3 });
    const body = (await run(controller, "read_response_body", { requestId: "r1", text: true })).structuredContent;
    expect(body).toMatchObject({ size: 11, text: '{"ok":true}' });
    expect((await run(controller, "stop_network_capture")).structuredContent).toEqual(OK);
    expect(actionCalls(controller)).toEqual([
      { method: "startNetworkCapture", params: { urls: ["*/api/*"], sources: ["document"], rawHeaders: true, tab: DEFAULT_TAB } },
      { method: "readCapturedRequests", params: { since: 0, limit: 10, tab: DEFAULT_TAB } },
      { method: "readResponseBody", params: { requestId: "r1", tab: DEFAULT_TAB } },
      { method: "stopNetworkCapture", params: { tab: DEFAULT_TAB } },
    ]);
  });

  it("refuses an unknown source and a non-integer limit before the engine", async () => {
    const controller = scriptedController({});
    expect(text(await call(controller, "start_network_capture", { sources: ["websocket"] }))).toContain("sources must hold only");
    expect(text(await call(controller, "read_captured_requests", { limit: 1.5 }))).toContain("limit must be an integer");
    expect(actionCalls(controller)).toEqual([]);
  });

  it("arm_response_wait and response_wait_outcome pass the filter and the timeout as waitMs", async () => {
    const controller = scriptedController({
      armResponseWait: () => ({ waitId: "w1" }),
      responseWaitOutcome: () => ({ request, body: { dataBase64: Buffer.from("héllo").toString("base64"), size: 6, truncated: false } }),
    });
    expect((await run(controller, "arm_response_wait", { url: "*/register*", method: "POST", status: 200 })).structuredContent).toEqual({ waitId: "w1" });
    const outcome = (await run(controller, "response_wait_outcome", { waitId: "w1", timeoutMs: 2500, text: true })).structuredContent;
    expect(outcome).toMatchObject({ request: { requestId: "r1" }, text: "héllo" });
    expect(actionCalls(controller).map((entry) => entry.params)).toEqual([
      { url: "*/register*", method: "POST", status: 200, tab: DEFAULT_TAB },
      { waitId: "w1", waitMs: 2500, tab: DEFAULT_TAB },
    ]);
  });

  it("passes the timeout code of the engine to the agent", async () => {
    const controller = scriptedController({
      responseWaitOutcome: () => {
        throw Object.assign(new Error("no response matched */register* within 30000ms"), { code: "timeout" });
      },
    });
    await expect(run(controller, "response_wait_outcome", { waitId: "w1" })).rejects.toMatchObject({ code: "timeout" });
    expect(actionCalls(controller)[0]!.params).toEqual({ waitId: "w1", waitMs: 30000, tab: DEFAULT_TAB });
  });
});

describe("page state tools", () => {
  it("navigate waits for load by default and not for commit", async () => {
    const controller = scriptedController({
      navigate: ({ url }) => ({ url, status: 200 }),
      waitForLoadState: () => loadState("https://a.test/"),
    });
    expect((await run(controller, "navigate", { url: "https://a.test/" })).structuredContent).toEqual({ url: "https://a.test/", status: 200 });
    await run(controller, "navigate", { url: "https://a.test/", waitUntil: "commit" });
    await run(controller, "navigate", { url: "https://a.test/", waitUntil: "networkidle" });
    expect(actionCalls(controller).map((entry) => entry.method)).toEqual(["navigate", "waitForLoadState", "navigate", "navigate", "waitForLoadState"]);
    expect(actionCalls(controller)[4]!.params).toEqual({ state: "networkidle", timeoutMs: 30000, tab: DEFAULT_TAB });
  });

  it("frames, events, load state and the load wait map to one engine call each", async () => {
    const controller = scriptedController({
      listFrames: () => ({ frames: [] }),
      readFrameEvents: () => ({ events: [], cursor: 0, truncated: false }),
      readLoadState: () => loadState("https://a.test/"),
      waitForLoadState: () => loadState("https://a.test/next", 2),
    });
    await run(controller, "list_frames");
    await run(controller, "frame_events", { since: 4 });
    await run(controller, "load_state");
    const waited = await run(controller, "wait_for_load_state", { minNavigationCount: 2, timeoutMs: 900 });
    expect(waited.structuredContent).toMatchObject({ navigationCount: 2 });
    expect(actionCalls(controller)).toEqual([
      { method: "listFrames", params: { tab: DEFAULT_TAB } },
      { method: "readFrameEvents", params: { since: 4, tab: DEFAULT_TAB } },
      { method: "readLoadState", params: { tab: DEFAULT_TAB } },
      { method: "waitForLoadState", params: { state: "load", minNavigationCount: 2, timeoutMs: 900, tab: DEFAULT_TAB } },
    ]);
  });

  it("wait_for_url polls the committed URL against the glob, then waits for the state", async () => {
    const urls = ["https://app.example.com/login", "https://app.example.com/login", "https://app.example.com/dashboard?x=1"];
    const controller = scriptedController({
      readLoadState: () => loadState(urls.shift() ?? "https://app.example.com/dashboard?x=1"),
      waitForLoadState: () => loadState("https://app.example.com/dashboard?x=1"),
    });
    const result = await run(controller, "wait_for_url", { url: "https://app.example.com/dashboard*", state: "load", timeoutMs: 5000 });
    expect(result.structuredContent).toEqual({ url: "https://app.example.com/dashboard?x=1" });
    expect(controller.calls.filter((entry) => entry.method === "readLoadState")).toHaveLength(3);
    expect(controller.calls.at(-1)).toMatchObject({ method: "waitForLoadState", params: { state: "load", tab: DEFAULT_TAB } });
    // The tool resolves the default tab once, and every poll stays on it.
    expect(controller.calls.filter((entry) => entry.method === "listTabs")).toHaveLength(1);
    expect(actionCalls(controller).every((entry) => (entry.params as { tab?: string }).tab === DEFAULT_TAB)).toBe(true);
  });

  it("wait_for_url treats ? as a literal and fails with timeout", async () => {
    const controller = scriptedController({ readLoadState: () => loadState("https://app.example.com/dashboardAx=1") });
    const result = await call(controller, "wait_for_url", { url: "https://app.example.com/dashboard?x=1", timeoutMs: 120 });
    expect(text(result)).toMatch(/^timeout: wait_for_url: no committed main-frame URL matched/);
  });

  it("wait_for_function polls until the value is truthy, and a script error fails at once", async () => {
    const values: unknown[] = [null, 0, { done: true }];
    const controller = scriptedController({
      evaluate: ({ script }) =>
        script === "boom()" ? { kind: "script", world: "isolated", ok: false, error: "boom is not defined" } : { kind: "script", world: "isolated", ok: true, json: values.shift() },
    });
    const result = await run(controller, "wait_for_function", { expression: "window.done", pollingMs: 10, frameId: "f3" });
    expect(result.structuredContent).toEqual({ json: { done: true } });
    expect(actionCalls(controller)[0]!.params).toEqual({ script: "window.done", world: "isolated", frameId: "f3", tab: DEFAULT_TAB });
    expect(text(await call(controller, "wait_for_function", { expression: "boom()" }))).toContain("boom is not defined");
    const never = scriptedController({ evaluate: () => ({ kind: "script", world: "isolated", ok: true, json: false }) });
    expect(text(await call(never, "wait_for_function", { expression: "false", timeoutMs: 50, pollingMs: 10 }))).toMatch(/^timeout: /);
  });

  it("page_content reads the frame HTML in the isolated world", async () => {
    const controller = scriptedController({
      evaluate: () => ({ kind: "script", world: "isolated", ok: true, json: { url: "https://frame.test/", html: "<html></html>" } }),
    });
    expect((await run(controller, "page_content", { frameId: "f2" })).structuredContent).toEqual({ url: "https://frame.test/", html: "<html></html>" });
    expect(actionCalls(controller)[0]!.params).toMatchObject({ world: "isolated", frameId: "f2", tab: DEFAULT_TAB });
  });

  it("wait_for answers a coded timeout", async () => {
    const controller = scriptedController({
      snapshot: () => ({ url: "u", title: "t", tree: { ref: "root", role: "document", name: "t", children: [] }, elements: [] }),
    });
    expect(text(await call(controller, "wait_for", { text: "never", timeoutMs: 60 }))).toMatch(/^timeout: wait_for: timed out after 60ms$/);
  });

  it("screenshot passes clip and frameId and refuses ref with either", async () => {
    const controller = scriptedController({ screenshot: () => ({ format: "png", width: 1, height: 1, dataBase64: "AA" }) });
    await run(controller, "screenshot", { clip: { x: 1, y: 2, width: 3, height: 4 }, frameId: "f2" });
    expect(actionCalls(controller)[0]!.params).toEqual({ clip: { x: 1, y: 2, width: 3, height: 4 }, frameId: "f2", tab: DEFAULT_TAB });
    expect(text(await call(controller, "screenshot", { ref: "e1", frameId: "f2" }))).toBe("ref goes alone, without clip or frameId");
    expect(text(await call(controller, "screenshot", { clip: { x: 0, y: 0, width: 0, height: 4 } }))).toContain("positive width");
  });

  it("evaluate passes frameId", async () => {
    const controller = scriptedController({ evaluate: () => ({ kind: "script", world: "main", ok: true, json: 1 }) });
    await run(controller, "evaluate", { script: "1", world: "main", frameId: "f7" });
    expect(actionCalls(controller)[0]!.params).toEqual({ script: "1", world: "main", frameId: "f7", tab: DEFAULT_TAB });
  });
});

describe("tab scope of the browser tools", () => {
  it("sends a named tab on every engine call of a tab-scoped tool, with no listTabs", async () => {
    const controller = scriptedController({
      startNetworkCapture: () => ({ startedAt: 1 }),
      listFrames: () => ({ frames: [] }),
      setDialogPolicy: () => OK,
      pointAt: () => OK,
      keyboard: () => OK,
    });
    await run(controller, "start_network_capture", { tab: "tab-7" });
    await run(controller, "list_frames", { tab: "tab-7" });
    await run(controller, "set_dialog_policy", { action: "dismiss", tab: "tab-7" });
    await run(controller, "mouse_drag", { fromX: 1, fromY: 2, toX: 3, toY: 4, tab: "tab-7" });
    await run(controller, "keyboard_press", { key: "Tab", tab: "tab-7" });
    expect(controller.calls.map((entry) => entry.method)).not.toContain("listTabs");
    expect(controller.calls.map((entry) => (entry.params as { tab?: string }).tab)).toEqual(["tab-7", "tab-7", "tab-7", "tab-7", "tab-7"]);
  });
});

describe("cookie, dialog, mouse and keyboard tools", () => {
  it("set_cookies checks each cookie and passes every field, with no tab", async () => {
    const controller = scriptedController({
      setCookies: ({ cookies }) => ({ results: cookies.map((cookie) => ({ name: cookie.name, domain: cookie.domain ?? "", path: "/", ok: true })) }),
      clearCookies: () => ({ removed: 3 }),
    });
    const cookie = { name: "sid", value: "v", domain: ".app.example.com", path: "/", expires: 2000000000, httpOnly: true, secure: true, sameSite: "Lax" };
    expect((await run(controller, "set_cookies", { cookies: [cookie] })).structuredContent).toMatchObject({ results: [{ name: "sid", ok: true }] });
    expect(controller.calls[0]).toEqual({ method: "setCookies", params: { cookies: [cookie] } });
    expect((await run(controller, "clear_cookies", { domain: "app.example.com" })).structuredContent).toEqual({ removed: 3 });
    expect(controller.calls[1]).toEqual({ method: "clearCookies", params: { domain: "app.example.com" } });
    expect(text(await call(controller, "set_cookies", { cookies: [{ name: "a", value: "b" }] }))).toContain("needs a url or a domain");
    expect(text(await call(controller, "set_cookies", { cookies: [] }))).toContain("non-empty array");
    expect(text(await call(controller, "set_cookies", { cookies: [{ ...cookie, priority: "High" }] }))).toContain("unknown field priority");
  });

  it("set_dialog_policy and read_dialogs map to the engine", async () => {
    const controller = scriptedController({
      setDialogPolicy: () => OK,
      readDialogs: () => ({ dialogs: [], cursor: 0, truncated: false }),
    });
    await run(controller, "set_dialog_policy", { action: "accept", promptText: "yes", minDelayMs: 100, maxDelayMs: 200 });
    await run(controller, "read_dialogs", { since: 1 });
    expect(actionCalls(controller).map((entry) => entry.params)).toEqual([
      { action: "accept", promptText: "yes", minDelayMs: 100, maxDelayMs: 200, tab: DEFAULT_TAB },
      { since: 1, tab: DEFAULT_TAB },
    ]);
    expect(text(await call(controller, "set_dialog_policy", { action: "dismiss", minDelayMs: 300, maxDelayMs: 200 }))).toContain("minDelayMs");
    expect(text(await call(controller, "set_dialog_policy", {}))).toContain("action must be one of");
  });

  it("mouse_drag, keyboard_press and keyboard_type send one controller action each", async () => {
    const controller = scriptedController({ pointAt: () => OK, keyboard: () => OK });
    await run(controller, "mouse_drag", { fromX: 10, fromY: 20, toX: 200, toY: 20 });
    await run(controller, "keyboard_press", { key: "Enter" });
    await run(controller, "keyboard_type", { text: "hi" });
    expect(actionCalls(controller)).toEqual([
      { method: "pointAt", params: { kind: "drag", x: 10, y: 20, toX: 200, toY: 20, button: "left", tab: DEFAULT_TAB } },
      { method: "keyboard", params: { kind: "press", key: "Enter", tab: DEFAULT_TAB } },
      { method: "keyboard", params: { kind: "type", text: "hi", tab: DEFAULT_TAB } },
    ]);
  });

  it("mouse_press passes any duration of 1 ms or more unclamped and refuses less (amendment A2)", async () => {
    const controller = scriptedController({ pointAt: () => OK });
    await run(controller, "mouse_press", { x: 40, y: 135, durationMs: 4000 });
    await run(controller, "mouse_press", { x: 40, y: 135, durationMs: 1, button: "left" });
    await run(controller, "mouse_press", { x: 40, y: 135, durationMs: 120000 });
    expect(actionCalls(controller)).toEqual([
      { method: "pointAt", params: { kind: "hold", x: 40, y: 135, button: "left", durationMs: 4000, tab: DEFAULT_TAB } },
      { method: "pointAt", params: { kind: "hold", x: 40, y: 135, button: "left", durationMs: 1, tab: DEFAULT_TAB } },
      { method: "pointAt", params: { kind: "hold", x: 40, y: 135, button: "left", durationMs: 120000, tab: DEFAULT_TAB } },
    ]);
    expect(text(await call(controller, "mouse_press", { x: 40, y: 135 }))).toBe("durationMs must be a number");
    expect(text(await call(controller, "mouse_press", { x: 40, y: 135, durationMs: 0.5 }))).toBe("durationMs must be a number of 1 or more; got 0.5");
    expect(text(await call(controller, "mouse_press", { x: 40, y: 135, durationMs: "5000" }))).toBe("durationMs must be a number");
    expect(actionCalls(controller)).toHaveLength(3);
  });

  it("a 120000 ms mouse_press waits for the whole hold and returns ok, with no timeout on the way", async () => {
    vi.useFakeTimers();
    try {
      const controller = scriptedController({
        pointAt: (action) => new Promise((resolve) => setTimeout(() => resolve(OK), action.kind === "hold" ? action.durationMs : 0)),
      });
      let answer: CallToolResult | undefined;
      const pending = call(controller, "mouse_press", { x: 40, y: 135, durationMs: 120000 }).then((result) => (answer = result));
      await vi.advanceTimersByTimeAsync(119999);
      expect(answer).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(answer?.isError).toBeFalsy();
      expect(answer?.structuredContent).toEqual(OK);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keyboard_press splits a modifier chord and keeps + and a+b whole (spec 2.3)", async () => {
    const controller = scriptedController({ keyboard: () => OK });
    await run(controller, "keyboard_press", { key: "Control+a" });
    await run(controller, "keyboard_press", { key: "Shift+Tab" });
    await run(controller, "keyboard_press", { key: "Control+Shift+ArrowLeft" });
    await run(controller, "keyboard_press", { key: "+" });
    await run(controller, "keyboard_press", { key: "a+b" });
    await run(controller, "keyboard_press", { key: "a", modifiers: ["Meta"] });
    await run(controller, "keyboard_press", { key: "Enter", modifiers: [] });
    expect(actionCalls(controller).map((entry) => entry.params)).toEqual([
      { kind: "press", key: "a", modifiers: ["Control"], tab: DEFAULT_TAB },
      { kind: "press", key: "Tab", modifiers: ["Shift"], tab: DEFAULT_TAB },
      { kind: "press", key: "ArrowLeft", modifiers: ["Control", "Shift"], tab: DEFAULT_TAB },
      { kind: "press", key: "+", tab: DEFAULT_TAB },
      { kind: "press", key: "a+b", tab: DEFAULT_TAB },
      { kind: "press", key: "a", modifiers: ["Meta"], tab: DEFAULT_TAB },
      { kind: "press", key: "Enter", tab: DEFAULT_TAB },
    ]);
  });

  it("keyboard_press refuses a chord plus a list, and a repeated or unknown modifier, before the engine", async () => {
    const controller = scriptedController({ keyboard: () => OK });
    expect(text(await call(controller, "keyboard_press", { key: "Control+a", modifiers: ["Shift"] }))).toContain("not both");
    expect(text(await call(controller, "keyboard_press", { key: "a", modifiers: ["Shift", "Shift"] }))).toContain("each key once");
    expect(text(await call(controller, "keyboard_press", { key: "a", modifiers: ["Super"] }))).toContain("modifiers must hold only");
    expect(text(await call(controller, "keyboard_press", { key: "Control+Control+a" }))).toContain("names a modifier twice");
    expect(actionCalls(controller)).toEqual([]);
  });

  it("press_key with a chord focuses the element with a click, then presses the key with its modifiers", async () => {
    const controller = scriptedController({
      snapshot: () => ({ url: "https://example.com/", title: "t", tree: { ref: "e0", role: "document", name: "", children: [] }, elements: [], focusedRef: "e1" }),
      click: () => OK,
      press: () => OK,
      keyboard: () => OK,
    });
    await run(controller, "press_key", { ref: "e2", key: "Control+a" });
    await run(controller, "press_key", { ref: "e1", key: "Tab", modifiers: ["Shift"] });
    await run(controller, "press_key", { ref: "e2", key: "Enter" });
    expect(actionCalls(controller).map(({ method, params }) => ({ method, params }))).toEqual([
      { method: "snapshot", params: { tab: DEFAULT_TAB } },
      { method: "click", params: { ref: "e2", humanInput: true, tab: DEFAULT_TAB } },
      { method: "keyboard", params: { kind: "press", key: "a", modifiers: ["Control"], tab: DEFAULT_TAB } },
      { method: "snapshot", params: { tab: DEFAULT_TAB } },
      { method: "keyboard", params: { kind: "press", key: "Tab", modifiers: ["Shift"], tab: DEFAULT_TAB } },
      { method: "press", params: { ref: "e2", key: "Enter", humanInput: true, tab: DEFAULT_TAB } },
    ]);
  });
});

describe("history tools (agent-input-gaps spec 2.4)", () => {
  it("go_back, go_forward and reload call goHistory, wait for the load state and return its url", async () => {
    const controller = scriptedController({
      goHistory: ({ action }) => ({ url: `https://example.com/${action}` }),
      waitForLoadState: () => loadState("https://example.com/"),
    });
    expect((await run(controller, "go_back")).structuredContent).toEqual({ url: "https://example.com/back" });
    expect((await run(controller, "go_forward", { waitUntil: "commit" })).structuredContent).toEqual({ url: "https://example.com/forward" });
    expect((await run(controller, "reload", { waitUntil: "domcontentloaded" })).structuredContent).toEqual({ url: "https://example.com/reload" });
    expect(actionCalls(controller)).toEqual([
      { method: "goHistory", params: { action: "back", tab: DEFAULT_TAB } },
      { method: "waitForLoadState", params: { state: "load", timeoutMs: 30000, tab: DEFAULT_TAB } },
      { method: "goHistory", params: { action: "forward", tab: DEFAULT_TAB } },
      { method: "goHistory", params: { action: "reload", tab: DEFAULT_TAB } },
      { method: "waitForLoadState", params: { state: "domcontentloaded", timeoutMs: 30000, tab: DEFAULT_TAB } },
    ]);
  });

  it("shows no_history from the engine and refuses an unknown waitUntil", async () => {
    const controller = scriptedController({
      goHistory: () => {
        throw new ToolError("no_history", "no history entry to go back to");
      },
    });
    expect(text(await call(controller, "go_back"))).toBe("no_history: no history entry to go back to");
    expect(text(await call(controller, "reload", { waitUntil: "idle" }))).toContain("waitUntil must be one of");
  });
});
