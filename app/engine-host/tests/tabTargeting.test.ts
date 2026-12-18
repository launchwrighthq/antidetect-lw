import { describe, expect, it } from "vitest";
import type { EngineMethod, EngineParams, EngineResult, Snapshot, SnapshotElement, TabInfo } from "@antidetect/contracts";
import { AutomationClient } from "../src/automationClient.ts";
import type { EngineClient } from "../src/ipcClient.ts";
import { EngineInputInjector } from "../src/input/engineInputInjector.ts";
import { mulberry32 } from "./helpers.ts";

interface Call {
  method: EngineMethod;
  params: Record<string, unknown>;
}

function element(ref: string, x: number, y: number): SnapshotElement {
  return { ref, role: "textbox", name: ref, box: { x, y, width: 100, height: 40 }, focusable: true, editable: true };
}

const TAB_B: TabInfo = { id: "tab-b", url: "https://b.example", title: "b", windowId: "w2", active: true, default: true };

// Records every call. A snapshot answers the elements of the tab it names, so
// one ref sits at a different place on each tab.
class TabRecordingClient implements EngineClient {
  readonly calls: Call[] = [];
  readonly elementsByTab = new Map<string, SnapshotElement[]>([
    ["", [element("e1", 100, 100)]],
    ["tab-a", [element("e1", 300, 300)]],
    ["tab-b", [element("e1", 900, 500)]],
  ]);

  async call<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
    const recorded = params as Record<string, unknown>;
    this.calls.push({ method, params: recorded });
    return this.answer(method, recorded.tab as string | undefined) as EngineResult<M>;
  }

  async close(): Promise<void> {}

  private answer(method: EngineMethod, tab: string | undefined): unknown {
    switch (method) {
      case "snapshot": {
        const snapshot: Snapshot = {
          url: "https://example.com",
          title: "probe",
          tree: { ref: "root", role: "document", name: "probe", children: [] },
          elements: this.elementsByTab.get(tab ?? "") ?? [],
        };
        return snapshot;
      }
      case "evaluate":
        return { kind: "script", world: "isolated", ok: true, json: [1280, 720] };
      case "fileChooserOutcome":
        return { state: "none" };
      case "readConsole":
        return { messages: [] };
      case "readNetwork":
        return { requests: [] };
      case "listTabs":
        return { tabs: [TAB_B] };
      case "readTabProxyRequests":
        return { events: [{ seq: 4, at: 1000, tab: "tab-b" }], cursor: 4 };
      case "newTab":
      case "pinTab":
      case "moveTab":
      case "setTabProxy":
        return { tab: TAB_B };
      default:
        return { ok: true };
    }
  }
}

function setup() {
  const client = new TabRecordingClient();
  const injector = new EngineInputInjector(client, { touch: false });
  const automation = new AutomationClient(client, injector, {
    random: mulberry32(11),
    pointerStart: { x: 5, y: 5 },
    viewport: { width: 1280, height: 720 },
  });
  return { client, automation };
}

function gestureCalls(client: TabRecordingClient): Call[] {
  return client.calls.filter((call) => call.method === "dispatchGesture");
}

function firstPathPoint(call: Call): { x: number; y: number } {
  const gesture = (call.params as unknown as EngineParams<"dispatchGesture">).gesture;
  if (gesture.type !== "pointer") throw new Error(`expected a pointer gesture, got ${gesture.type}`);
  return gesture.pointer.path[0]!;
}

describe("AutomationClient tab targeting", () => {
  it("sends the tab on every tab-scoped engine call", async () => {
    const { client, automation } = setup();
    const tab = "tab-a";
    await automation.navigate("https://a.example", { tab });
    await automation.snapshot({ tab });
    await automation.screenshot({ ref: "e1", tab });
    await automation.click("e1", { tab });
    await automation.hover("e1", { tab });
    await automation.type("e1", "hi", { tab });
    await automation.press("e1", "Enter", { tab });
    await automation.scroll(0, 120, { tab });
    await automation.readConsole({ tab });
    await automation.readNetwork({ tab });
    await automation.evaluate("1", "main", { tab });
    await automation.armFileChooser(["/tmp/a.png"], { tab });
    await automation.fileChooserOutcome(0, { tab });
    await automation.dropFiles("e1", ["/tmp/a.png"], { tab });
    await automation.mouseMove({ x: 10, y: 10 }, { tab });
    await automation.clickAt({ x: 20, y: 20 }, "left", { tab });

    const methods = new Set(client.calls.map((call) => call.method));
    for (const method of [
      "navigate", "snapshot", "screenshot", "click", "hover", "type", "press", "scroll", "readConsole",
      "readNetwork", "evaluate", "armFileChooser", "fileChooserOutcome", "dropFiles", "dispatchGesture",
    ] as const) {
      expect(methods.has(method), method).toBe(true);
    }
    for (const call of client.calls) expect(call.params.tab, call.method).toBe(tab);
  });

  it("sends the tab on the browser-client methods: frames, capture, dialogs, drag and keys", async () => {
    const { client, automation } = setup();
    const tab = "tab-a";
    await automation.evaluate("1", "isolated", { frameId: "f12", tab });
    await automation.screenshot({ clip: { x: 1, y: 2, width: 3, height: 4 }, frameId: "f12", tab });
    await automation.direct("startNetworkCapture", { tab });
    await automation.direct("listFrames", { tab });
    await automation.direct("setDialogPolicy", { action: "dismiss", tab });
    await automation.doubleClickAt({ x: 30, y: 30 }, "left", { tab });
    await automation.dragBetween({ x: 40, y: 40 }, { x: 200, y: 40 }, "left", { tab });
    await automation.keyboardType("ab", { tab });
    await automation.keyboardPress("Enter", { tab });

    expect(client.calls.find((call) => call.method === "evaluate" && call.params.frameId === "f12")?.params.tab).toBe(tab);
    expect(gestureCalls(client).length).toBeGreaterThanOrEqual(5);
    for (const call of client.calls) expect(call.params.tab, call.method).toBe(tab);
  });

  it("keeps the profile-wide cookie writes free of a tab", async () => {
    const { client, automation } = setup();
    await automation.direct("setCookies", { cookies: [{ name: "a", value: "b", domain: ".example.com" }] });
    await automation.direct("clearCookies", {});
    for (const call of client.calls) expect("tab" in call.params, call.method).toBe(false);
  });

  it("omits the tab param when no tab is given", async () => {
    const { client, automation } = setup();
    await automation.navigate("https://a.example");
    await automation.click("e1");
    await automation.type("e1", "x");
    await automation.scroll(0, 50);
    await automation.dropFiles("e1", ["/tmp/a.png"]);
    await automation.clickAt({ x: 20, y: 20 });
    for (const call of client.calls) expect("tab" in call.params, call.method).toBe(false);
  });

  it("keeps element boxes per tab", async () => {
    const { client, automation } = setup();
    await automation.click("e1", { tab: "tab-a", humanInput: true });
    await automation.click("e1", { tab: "tab-b", humanInput: true });
    const [onA, onB] = gestureCalls(client).map((call) => {
      const gesture = (call.params as unknown as EngineParams<"dispatchGesture">).gesture;
      if (gesture.type !== "pointer") throw new Error("expected a pointer gesture");
      return gesture.pointer.path.at(-1)!;
    });
    expect(onA).toMatchObject({ x: 350, y: 320 });
    expect(onB).toMatchObject({ x: 950, y: 520 });
  });

  it("a move on tab A leaves the start point of tab B as it was", async () => {
    const { client, automation } = setup();
    await automation.mouseMove({ x: 600, y: 400 }, { tab: "tab-a" });
    await automation.mouseMove({ x: 50, y: 60 }, { tab: "tab-b" });
    await automation.mouseMove({ x: 70, y: 80 }, { tab: "tab-a" });
    await automation.mouseMove({ x: 90, y: 90 });

    const starts = gestureCalls(client).map(firstPathPoint);
    expect(starts[0]).toMatchObject({ x: 5, y: 5 });
    expect(starts[1]).toMatchObject({ x: 5, y: 5 });
    expect(starts[2]).toMatchObject({ x: 600, y: 400 });
    expect(starts[3]).toMatchObject({ x: 5, y: 5 });
  });

  it("a call that names a tab never reads the pointer or boxes of a call with no tab", async () => {
    const { client, automation } = setup();
    await automation.snapshot();
    await automation.mouseMove({ x: 600, y: 400 });
    await automation.mouseMove({ x: 10, y: 10 }, { tab: "" });
    await automation.mouseMove({ x: 20, y: 20 }, { tab: "tab-a" });
    await automation.mouseMove({ x: 30, y: 30 });
    await automation.click("e1", { tab: "tab-a", humanInput: true });

    const starts = gestureCalls(client).map(firstPathPoint);
    expect(starts.slice(0, 4)).toMatchObject([{ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 5 }, { x: 600, y: 400 }]);
    expect(client.calls.filter((call) => call.method === "snapshot").map((call) => call.params.tab)).toEqual([
      undefined,
      "tab-a",
    ]);
  });

  it("closeTab drops the pointer of that tab", async () => {
    const { client, automation } = setup();
    await automation.mouseMove({ x: 600, y: 400 }, { tab: "tab-a" });
    await automation.closeTab("tab-a");
    await automation.mouseMove({ x: 10, y: 10 }, { tab: "tab-a" });
    expect(firstPathPoint(gestureCalls(client)[1]!)).toMatchObject({ x: 5, y: 5 });
  });

  it("maps listTabs, newTab and closeTab to the engine methods", async () => {
    const { client, automation } = setup();
    expect(await automation.listTabs()).toEqual([TAB_B]);
    expect(await automation.newTab()).toEqual(TAB_B);
    expect(await automation.newTab({ url: "https://b.example", window: false })).toEqual(TAB_B);
    expect(await automation.newTab({ url: "https://c.example", window: false, foreground: true })).toEqual(TAB_B);
    expect(await automation.closeTab("tab-b")).toEqual({ ok: true });
    expect(client.calls).toEqual([
      { method: "listTabs", params: {} },
      { method: "newTab", params: {} },
      { method: "newTab", params: { url: "https://b.example", window: false } },
      { method: "newTab", params: { url: "https://c.example", window: false, foreground: true } },
      { method: "closeTab", params: { tab: "tab-b" } },
    ]);
  });

  it("maps pinTab and moveTab to the engine methods and answers the tab", async () => {
    const { client, automation } = setup();
    expect(await automation.pinTab("tab-b", true)).toEqual(TAB_B);
    expect(await automation.pinTab("tab-b", false)).toEqual(TAB_B);
    expect(await automation.moveTab({ tab: "tab-b", index: 2, window: "w1" })).toEqual(TAB_B);
    expect(client.calls).toEqual([
      { method: "pinTab", params: { tab: "tab-b", pinned: true } },
      { method: "pinTab", params: { tab: "tab-b", pinned: false } },
      { method: "moveTab", params: { tab: "tab-b", index: 2, window: "w1" } },
    ]);
  });

  it("maps the proxy rule methods and the rule of a new tab to the engine", async () => {
    const { client, automation } = setup();
    const table = { routes: [{ rule: "r1", port: 41001 }], domains: [{ domain: "example.com", rule: "r1" }] };
    expect(await automation.setProxyRoutes(table)).toEqual({ ok: true });
    expect(await automation.setTabProxy({ tab: "tab-b", rule: "r1" })).toEqual(TAB_B);
    expect(await automation.setTabProxy({ tab: "tab-b", rule: null, reload: false })).toEqual(TAB_B);
    expect(await automation.newTab({ url: "https://example.com", window: false, proxyRule: "r1" })).toEqual(TAB_B);
    expect(await automation.readTabProxyRequests({ since: 3, waitMs: 0 })).toEqual({
      events: [{ seq: 4, at: 1000, tab: "tab-b" }],
      cursor: 4,
    });
    expect(client.calls).toEqual([
      { method: "setProxyRoutes", params: table },
      { method: "setTabProxy", params: { tab: "tab-b", rule: "r1" } },
      { method: "setTabProxy", params: { tab: "tab-b", rule: null, reload: false } },
      { method: "newTab", params: { url: "https://example.com", window: false, proxyRule: "r1" } },
      { method: "readTabProxyRequests", params: { since: 3, waitMs: 0 } },
    ]);
  });
});

describe("EngineInputInjector tab targeting", () => {
  it("sends dispatchGesture with the tab only when the gesture call carries one", async () => {
    const client = new TabRecordingClient();
    const injector = new EngineInputInjector(client, { touch: false });
    const steps = [{ deltaX: 0, deltaY: 40, offsetMs: 0 }];
    await injector.scroll({ steps }, "tab-a");
    await injector.keys({ strokes: [{ key: "a", dwellMs: 50, flightMs: 0 }] }, "tab-b");
    await injector.scroll({ steps });
    expect(client.calls.map((call) => call.params.tab)).toEqual(["tab-a", "tab-b", undefined]);
    expect("tab" in client.calls[2]!.params).toBe(false);
  });
});
