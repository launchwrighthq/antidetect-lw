// Human input for script input (automation-port spec 2.6, R9, R10 unit part),
// and on extension surfaces behind the extension switch (extension-automation D16).
// A fake automation client records each gesture; a real ToolDispatcher gives
// the tab lanes, so a routed CDP click and an MCP tool click on one tab queue.

import { describe, expect, it } from "vitest";
import type { TabInfo } from "@antidetect/contracts";
import type { AutomationClient } from "@antidetect/engine-host";
import { createToolDispatcher, type ControllerResolver, type EngineController } from "@antidetect/mcp";
import { CdpBridge, cdpInputRouter, type CdpAnswer, type CdpInterceptor, type CdpRequest } from "../src/index.ts";
import { FakeClientSocket, fakeChrome, until } from "./support/cdpDoubles.ts";

interface Span {
  name: string;
  args: unknown[];
  start: number;
  end: number;
}

const TABS: TabInfo[] = [
  { id: "tab-1", url: "u", title: "t", windowId: "w", active: true, default: true, targetId: "T1" },
  { id: "tab-2", url: "u", title: "t", windowId: "w", active: false, default: false, targetId: "T2" },
];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function recordingAutomation(spans: Span[], gestureMs = 40): AutomationClient {
  const gesture =
    (name: string) =>
    async (...args: unknown[]) => {
      const start = performance.now();
      await sleep(gestureMs);
      spans.push({ name, args, start, end: performance.now() });
      return { ok: true };
    };
  return {
    listTabs: async () => TABS,
    mouseMove: gesture("mouseMove"),
    clickAt: gesture("clickAt"),
    doubleClickAt: gesture("doubleClickAt"),
    dragBetween: gesture("dragBetween"),
    scroll: gesture("scroll"),
    keyboardPress: gesture("keyboardPress"),
    keyboardType: gesture("keyboardType"),
  } as unknown as AutomationClient;
}

function recordingController(spans: Span[]): EngineController {
  return {
    call: async () => ({ tabs: TABS }),
    pointAt: async (action: unknown) => {
      const start = performance.now();
      await sleep(40);
      spans.push({ name: "tool pointAt", args: [action], start, end: performance.now() });
    },
    keyboard: async () => undefined,
  } as unknown as EngineController;
}

function setup(touch = false) {
  const spans: Span[] = [];
  const resolver: ControllerResolver = {
    resolve: () => ({ id: "p1", controller: recordingController(spans) }),
    list: () => [],
  };
  const dispatcher = createToolDispatcher(resolver);
  const targets = new Map([["S1", "T1"], ["S2", "T2"]]);
  const router: CdpInterceptor = cdpInputRouter({
    profileId: "p1",
    automation: recordingAutomation(spans),
    lanes: dispatcher,
    touch,
    targetOf: (sessionId) => targets.get(sessionId),
  });
  let nextId = 1;
  const send = (method: string, params: Record<string, unknown>, sessionId = "S1") =>
    router({ id: nextId++, method, params, sessionId } satisfies CdpRequest);
  return { spans, dispatcher, router, send };
}

const mouse = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({
  type,
  x,
  y,
  button: "left",
  clickCount: 1,
  ...extra,
});

describe("cdpInputRouter", () => {
  it("turns a move, press and release into mouseMove and clickAt on the session's tab", async () => {
    const { spans, send } = setup();
    await send("Input.dispatchMouseEvent", mouse("mouseMoved", 10, 20, { button: "none" }));
    expect(send("Input.dispatchMouseEvent", mouse("mousePressed", 10, 20))).toEqual({ result: {} });
    const release = send("Input.dispatchMouseEvent", mouse("mouseReleased", 10, 20));
    expect(release).toBeInstanceOf(Promise);
    let replied = false;
    void (release as Promise<CdpAnswer>).then(() => (replied = true));
    await sleep(5);
    // The release replies only after the gesture.
    expect(replied).toBe(false);
    expect(await release).toEqual({ result: {} });
    expect(spans.map((span) => [span.name, span.args])).toEqual([
      ["mouseMove", [{ x: 10, y: 20 }, { tab: "tab-1" }]],
      ["clickAt", [{ x: 10, y: 20 }, "left", { tab: "tab-1" }]],
    ]);
  });

  it("routes a double click, a drag over buffered moves and a wheel", async () => {
    const { spans, send } = setup();
    send("Input.dispatchMouseEvent", mouse("mousePressed", 5, 5, { clickCount: 2 }));
    await send("Input.dispatchMouseEvent", mouse("mouseReleased", 5, 5, { clickCount: 2 }));
    send("Input.dispatchMouseEvent", mouse("mousePressed", 1, 1));
    expect(send("Input.dispatchMouseEvent", mouse("mouseMoved", 2, 2))).toEqual({ result: {} });
    await send("Input.dispatchMouseEvent", mouse("mouseReleased", 9, 9));
    await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 3, y: 3, deltaX: 0, deltaY: 120 }, "S2");
    expect(spans.map((span) => [span.name, span.args])).toEqual([
      ["doubleClickAt", [{ x: 5, y: 5 }, "left", { tab: "tab-1" }]],
      ["dragBetween", [{ x: 1, y: 1 }, { x: 9, y: 9 }, "left", { tab: "tab-1" }]],
      ["scroll", [0, 120, { tab: "tab-2" }]],
    ]);
  });

  it("types a key pair as one stroke and inserted text as planned keys", async () => {
    const { spans, send } = setup();
    expect(send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", text: "a" })).toEqual({ result: {} });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "a" });
    expect(send("Input.dispatchKeyEvent", { type: "keyDown", key: "Shift", modifiers: 8 })).toEqual({ result: {} });
    send("Input.dispatchKeyEvent", { type: "keyDown", key: "A", text: "A", modifiers: 8 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "A", modifiers: 8 });
    await send("Input.insertText", { text: "abc" });
    expect(spans.map((span) => [span.name, span.args])).toEqual([
      ["keyboardPress", ["a", { tab: "tab-1" }]],
      ["keyboardPress", ["A", { tab: "tab-1" }]],
      ["keyboardType", ["abc", { tab: "tab-1" }]],
    ]);
  });

  it("passes a key with Control, a modifier key, drag events and other Input methods", () => {
    const { spans, send } = setup();
    expect(send("Input.dispatchKeyEvent", { type: "keyDown", key: "Control", modifiers: 2 })).toBeNull();
    expect(send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", modifiers: 2 })).toBeNull();
    expect(send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", modifiers: 2 })).toBeNull();
    expect(send("Input.dispatchKeyEvent", { type: "keyUp", key: "Control" })).toBeNull();
    expect(send("Input.dispatchDragEvent", { type: "dragEnter", x: 1, y: 1 })).toBeNull();
    expect(send("Input.synthesizeTapGesture", { x: 1, y: 1 })).toBeNull();
    expect(send("Input.setIgnoreInputEvents", { ignore: false })).toBeNull();
    expect(send("DOM.scrollIntoViewIfNeeded", { nodeId: 1 })).toBeNull();
    expect(send("Input.dispatchMouseEvent", mouse("mousePressed", 1, 1, { button: "back" }))).toBeNull();
    expect(send("Input.dispatchMouseEvent", mouse("mouseReleased", 1, 1, { button: "back" }))).toBeNull();
    // A session the client attached to no known target passes too.
    expect(send("Input.dispatchMouseEvent", mouse("mousePressed", 1, 1), "UNKNOWN")).toBeNull();
    expect(spans).toEqual([]);
  });

  it("taps through clickAt on a touch config", async () => {
    const { spans, send } = setup(true);
    expect(send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 4, y: 6 }] })).toEqual({ result: {} });
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    // A touch screen has no hover, so a lone move does nothing.
    expect(send("Input.dispatchMouseEvent", mouse("mouseMoved", 1, 1))).toEqual({ result: {} });
    expect(spans.map((span) => [span.name, span.args])).toEqual([["clickAt", [{ x: 4, y: 6 }, "left", { tab: "tab-1" }]]]);
  });

  it("queues a routed click and an MCP tool click on one tab, and both succeed", async () => {
    const { spans, dispatcher, send } = setup();
    send("Input.dispatchMouseEvent", mouse("mousePressed", 10, 10));
    const routed = send("Input.dispatchMouseEvent", mouse("mouseReleased", 10, 10)) as Promise<CdpAnswer>;
    const tool = dispatcher.run("click_at", { profile: "p1", tab: "tab-1", x: 20, y: 20 });
    const [answer, result] = await Promise.all([routed, tool]);
    expect(answer).toEqual({ result: {} });
    expect(result.isError).not.toBe(true);
    expect(spans).toHaveLength(2);
    const [first, second] = [...spans].sort((a, b) => a.start - b.start);
    expect(second!.start).toBeGreaterThanOrEqual(first!.end);
  });

  it("passes every Input call with human input off: the bridge gets no router", async () => {
    const chrome = fakeChrome();
    const bridge = new CdpBridge(chrome.pipe, { interceptors: [] });
    const client = new FakeClientSocket();
    bridge.attach(client);
    client.frame({ id: 1, method: "Input.dispatchMouseEvent", sessionId: "S1", params: mouse("mousePressed", 1, 1) });
    await until(() => client.sent.length === 1);
    expect(chrome.received[0]).toMatchObject({ method: "Input.dispatchMouseEvent", sessionId: "S1" });
  });
});

describe("human input on extension surfaces (extension-automation D16)", () => {
  const POPUP: TabInfo = {
    id: "popup-3",
    url: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html",
    title: "Wallet",
    windowId: "w",
    active: true,
    default: false,
    targetId: "TP",
    kind: "extension_popup",
    extensionId: "abcdefghijklmnopabcdefghijklmnop",
  };

  function extensionSetup(switchOn: boolean) {
    const spans: Span[] = [];
    const automation = recordingAutomation(spans, 1);
    // The engine lists the popup only with the switch on.
    (automation as unknown as { listTabs: () => Promise<TabInfo[]> }).listTabs = async () => (switchOn ? [...TABS, POPUP] : TABS);
    const resolver: ControllerResolver = { resolve: () => ({ id: "p1", controller: recordingController(spans) }), list: () => [] };
    const targets = new Map([["S1", { targetId: "T1", url: "https://shop.example/" }], ["SP", { targetId: "TP", url: POPUP.url }]]);
    const router = cdpInputRouter({
      profileId: "p1",
      automation,
      lanes: createToolDispatcher(resolver),
      touch: false,
      targetOf: (sessionId) => targets.get(sessionId)?.targetId,
      urlOf: (sessionId) => targets.get(sessionId)?.url,
      extensionAutomation: () => switchOn,
    });
    let nextId = 1;
    const send = (method: string, params: Record<string, unknown>, sessionId: string) =>
      router({ id: nextId++, method, params, sessionId } satisfies CdpRequest);
    return { spans, send };
  }

  it("maps a popup session to its surface id and clicks there through the planner with the switch on", async () => {
    const { spans, send } = extensionSetup(true);
    expect(send("Input.dispatchMouseEvent", mouse("mousePressed", 10, 20), "SP")).toEqual({ result: {} });
    expect(await send("Input.dispatchMouseEvent", mouse("mouseReleased", 10, 20), "SP")).toEqual({ result: {} });
    expect(spans.map((span) => [span.name, span.args])).toEqual([["clickAt", [{ x: 10, y: 20 }, "left", { tab: "popup-3" }]]]);
  });

  it("refuses every Input call on an extension target with extension_automation_off with the switch off", async () => {
    const { spans, send } = extensionSetup(false);
    for (const [method, params] of [
      ["Input.dispatchMouseEvent", mouse("mousePressed", 10, 20)],
      ["Input.dispatchKeyEvent", { type: "keyDown", key: "Control", modifiers: 2 }],
      ["Input.insertText", { text: "seed" }],
    ] as const) {
      const answer = (await send(method, params, "SP")) as CdpAnswer;
      expect(answer).toMatchObject({ error: { message: expect.stringMatching(/^extension_automation_off: /) } });
    }
    expect(await send("Input.dispatchMouseEvent", mouse("mouseMoved", 5, 5), "S1")).toEqual({ result: {} });
    expect(spans.map((span) => span.name)).toEqual(["mouseMove"]);
  });
});
