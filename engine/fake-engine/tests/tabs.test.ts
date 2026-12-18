import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Gesture } from "@antidetect/contracts";
import { connectEngineClient } from "../src/client.ts";
import { FakeEngine, makeHandlers } from "../src/fakeEngine.ts";
import { CHALLENGE_FRAME_URL } from "../src/frameFixture.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";
import { createEngineServer } from "../src/server.ts";

const dir = mkdtempSync(join(tmpdir(), "fake-engine-tabs-"));
const photo = join(dir, "photo.png");
writeFileSync(photo, Buffer.alloc(1234));

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const UPLOAD_URL = "https://example.com/upload";
const EXTENSION_POPUP = "chrome-extension://aaaabbbbccccddddeeeeffffgggghhhh/popup.html";

function launched(): FakeEngine {
  const engine = new FakeEngine();
  engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
  return engine;
}

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

function nodeValue(engine: FakeEngine, ref: string, tab?: string): string | undefined {
  return engine.snapshot({ tab }).tree.children.find((node) => node.ref === ref)?.value;
}

describe("tab lifecycle", () => {
  it("a launched engine has one blank active tab", () => {
    const { tabs } = launched().listTabs();
    expect(tabs).toEqual([
      { id: tabs[0]?.id, url: "about:blank", title: "blank", windowId: tabs[0]?.windowId, active: true, default: true, kind: "tab", pinned: false, index: 0 },
    ]);
  });

  it("newTab with window true opens an active tab in a new window that becomes the default", () => {
    const engine = launched();
    const [first] = engine.listTabs().tabs;
    const { tab } = engine.newTab({ url: "https://example.com/two", window: true });
    expect(tab).toMatchObject({ url: "https://example.com/two", title: "example.com/two", active: true, default: true });
    expect(tab.windowId).not.toBe(first?.windowId);
    expect(engine.listTabs().tabs).toEqual([{ ...first, default: false }, tab]);
    expect(engine.snapshot().url).toBe("https://example.com/two");
  });

  it("newTab opens a new window when window is left out", () => {
    const engine = launched();
    const [first] = engine.listTabs().tabs;
    expect(engine.newTab({}).tab.windowId).not.toBe(first?.windowId);
  });

  it("newTab with window false adds a background tab to the last active window", () => {
    const engine = launched();
    engine.navigate({ url: "https://example.com/one" });
    const [first] = engine.listTabs().tabs;
    const { tab } = engine.newTab({ url: "https://example.com/bg", window: false });
    expect(tab).toMatchObject({ windowId: first?.windowId, active: false, default: false, url: "https://example.com/bg" });
    expect(engine.listTabs().tabs.find((entry) => entry.id === first?.id)).toMatchObject({ active: true, default: true });
    expect(engine.snapshot().url).toBe("https://example.com/one");
  });

  it("newTab with window false and foreground true adds the active tab of the last active window", () => {
    const engine = launched();
    engine.navigate({ url: "https://example.com/one" });
    const [first] = engine.listTabs().tabs;
    const { tab } = engine.newTab({ url: "https://example.com/start", window: false, foreground: true });
    expect(tab).toMatchObject({ windowId: first?.windowId, active: true, default: true, url: "https://example.com/start" });
    expect(engine.listTabs().tabs.find((entry) => entry.id === first?.id)).toMatchObject({ active: false, default: false });
    expect(engine.snapshot().url).toBe("https://example.com/start");
  });

  it("newTab refuses a foreground that is not a boolean", () => {
    const params = { window: false, foreground: "yes" } as unknown as { foreground: boolean };
    expect(codeOf(() => launched().newTab(params))).toBe("invalid_params");
  });

  it("newTab with no url opens about:blank", () => {
    expect(launched().newTab({ window: false }).tab.url).toBe("about:blank");
  });

  it("closeTab removes the tab and refuses the only tab with last_tab", () => {
    const engine = launched();
    const [first] = engine.listTabs().tabs;
    const { tab } = engine.newTab({ window: true });
    expect(engine.closeTab({ tab: tab.id })).toEqual({ ok: true });
    expect(engine.listTabs().tabs.map((entry) => entry.id)).toEqual([first?.id]);
    expect(codeOf(() => engine.closeTab({ tab: first?.id ?? "" }))).toBe("last_tab");
    expect(engine.listTabs().tabs).toHaveLength(1);
  });

  it("closeTab of an unknown id fails with no_such_tab", () => {
    expect(codeOf(() => launched().closeTab({ tab: "tab-404" }))).toBe("no_such_tab");
  });

  it("closing the active tab activates the next tab of its window", () => {
    const engine = launched();
    const [first] = engine.listTabs().tabs;
    const { tab: background } = engine.newTab({ url: "https://example.com/bg", window: false });
    engine.closeTab({ tab: first?.id ?? "" });
    expect(engine.listTabs().tabs).toEqual([{ ...background, active: true, default: true, index: 0 }]);
    expect(engine.snapshot().url).toBe("https://example.com/bg");
  });

  it("closing the last tab of the last active window moves the default to the window before it", () => {
    const engine = launched();
    engine.navigate({ url: "https://example.com/one" });
    const { tab } = engine.newTab({ url: "https://example.com/two", window: true });
    engine.closeTab({ tab: tab.id });
    expect(engine.snapshot().url).toBe("https://example.com/one");
  });

  it("exactly one listed tab is the default, and it follows the tab a call with no tab drives", () => {
    const engine = launched();
    const defaults = (): string[] => engine.listTabs().tabs.filter((tab) => tab.default).map((tab) => tab.id);
    const [first] = engine.listTabs().tabs;
    engine.newTab({ window: false });
    expect(defaults()).toEqual([first?.id]);
    const { tab } = engine.newTab({ url: "https://example.com/two", window: true });
    expect(defaults()).toEqual([tab.id]);
    expect(engine.snapshot().url).toBe("https://example.com/two");
    engine.closeTab({ tab: tab.id });
    expect(defaults()).toEqual([first?.id]);
  });

  it("a relaunch starts with one tab and never reuses a tab id", () => {
    const engine = launched();
    const [first] = engine.listTabs().tabs;
    engine.newTab({ window: true });
    engine.close();
    expect(codeOf(() => engine.listTabs())).toBe("not_launched");
    expect(codeOf(() => engine.newTab({}))).toBe("not_launched");
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    const { tabs } = engine.listTabs();
    expect(tabs).toHaveLength(1);
    expect(tabs[0]?.id).not.toBe(first?.id);
    expect(engine.snapshot().elements.map((element) => element.ref)).toEqual(["e1", "e2", "e3", "e4"]);
  });
});

describe("tab-scoped methods", () => {
  const gesture: Gesture = { type: "keys", keys: { strokes: [{ key: "a", dwellMs: 50, flightMs: 0 }] } };
  const calls: Record<string, (engine: FakeEngine, tab: string) => unknown> = {
    navigate: (engine, tab) => engine.navigate({ url: "https://example.com", tab }),
    snapshot: (engine, tab) => engine.snapshot({ tab }),
    screenshot: (engine, tab) => engine.screenshot({ tab }),
    click: (engine, tab) => engine.click({ ref: "e3", humanInput: true, tab }),
    hover: (engine, tab) => engine.hover({ ref: "e3", humanInput: true, tab }),
    type: (engine, tab) => engine.type({ ref: "e2", text: "x", humanInput: true, tab }),
    press: (engine, tab) => engine.press({ ref: "e2", key: "Enter", humanInput: true, tab }),
    scroll: (engine, tab) => engine.scroll({ deltaX: 0, deltaY: 100, humanInput: true, tab }),
    readConsole: (engine, tab) => engine.readConsole({ tab }),
    readNetwork: (engine, tab) => engine.readNetwork({ tab }),
    evaluate: (engine, tab) => engine.evaluate({ script: "1", tab }),
    dispatchGesture: (engine, tab) => engine.dispatchGesture({ gesture, tab }),
    armFileChooser: (engine, tab) => engine.armFileChooser({ paths: [photo], tab }),
    fileChooserOutcome: (engine, tab) => engine.fileChooserOutcome({ waitMs: 0, tab }),
    dropFiles: (engine, tab) => engine.dropFiles({ ref: "e10", paths: [photo], path: [], tab }),
  };

  for (const [method, call] of Object.entries(calls)) {
    it(`${method} fails with no_such_tab for an unknown tab and records nothing`, () => {
      const engine = launched();
      expect(codeOf(() => call(engine, "tab-404"))).toBe("no_such_tab");
      expect(engine.inputEvents).toEqual([]);
    });

    it(`${method} fails with extension_automation_off for an extension window and records nothing (D2)`, () => {
      const engine = launched();
      const popup = engine.openExtensionWindow(EXTENSION_POPUP);
      expect(codeOf(() => call(engine, popup))).toBe("extension_automation_off");
      expect(engine.inputEvents).toEqual([]);
    });
  }

  it("each method acts on the named tab and, with no tab, on the default tab", () => {
    const engine = launched();
    const [first] = engine.listTabs().tabs;
    const { tab: second } = engine.newTab({ url: "https://example.com/two", window: false });
    engine.navigate({ url: "https://example.com/one" });
    engine.type({ ref: "e2", text: "default", humanInput: true });
    engine.type({ ref: `${second.id}:e2`, text: "named", humanInput: true, tab: second.id });
    expect(engine.snapshot({ tab: first?.id }).url).toBe("https://example.com/one");
    expect(nodeValue(engine, "e2", first?.id)).toBe("default");
    expect(nodeValue(engine, `${second.id}:e2`, second.id)).toBe("named");
    expect(engine.snapshot().url).toBe("https://example.com/two");
    expect(engine.inputEvents.map((event) => event.tab)).toEqual([first?.id, second.id]);
  });

  it("evaluate runs in the named tab's page", async () => {
    const engine = launched();
    const { tab } = engine.newTab({ url: "https://example.com/two", window: false });
    expect((await engine.evaluate({ script: "document.title", tab: tab.id })).json).toBe("example.com/two");
    expect((await engine.evaluate({ script: "document.title" })).json).toBe("blank");
  });
});

describe("extension pages with extension automation off (D2, D4)", () => {
  it("listTabs leaves out a chrome-extension:// tab, and the default tab stays on the page", () => {
    const engine = launched();
    const before = engine.listTabs().tabs;
    engine.openExtensionWindow(EXTENSION_POPUP);
    expect(engine.listTabs().tabs).toEqual(before);
    expect(engine.snapshot().url).toBe("about:blank");
  });

  it("closeTab of an extension window fails with extension_automation_off, and the last page tab stays last", () => {
    const engine = launched();
    const [only] = engine.listTabs().tabs;
    const popup = engine.openExtensionWindow(EXTENSION_POPUP);
    expect(codeOf(() => engine.closeTab({ tab: popup }))).toBe("extension_automation_off");
    expect(codeOf(() => engine.closeTab({ tab: only!.id }))).toBe("last_tab");
  });

  it("a newTab after the popup becomes the default tab as before", () => {
    const engine = launched();
    engine.openExtensionWindow(EXTENSION_POPUP);
    const { tab } = engine.newTab({ url: "https://example.com/two", window: true });
    expect(engine.listTabs().tabs.filter((candidate) => candidate.default)).toEqual([tab]);
  });

  it("refuses a URL of another scheme", () => {
    expect(() => launched().openExtensionWindow("https://example.com/")).toThrow(/chrome-extension/);
  });
});

describe("background tab", () => {
  function withBackground(): { engine: FakeEngine; first: string; background: string } {
    const engine = launched();
    const first = engine.listTabs().tabs[0]?.id ?? "";
    const background = engine.newTab({ url: "https://example.com/bg", window: false }).tab.id;
    return { engine, first, background };
  }

  function activeOf(engine: FakeEngine, id: string): boolean | undefined {
    return engine.listTabs().tabs.find((tab) => tab.id === id)?.active;
  }

  it("a click on a background tab activates it", () => {
    const { engine, first, background } = withBackground();
    engine.click({ ref: `${background}:e3`, humanInput: false, tab: background });
    expect(activeOf(engine, background)).toBe(true);
    expect(activeOf(engine, first)).toBe(false);
    expect(engine.inputEvents.at(-1)).toMatchObject({ type: "click", tab: background });
  });

  it("a gesture on a background tab activates it", () => {
    const { engine, background } = withBackground();
    const click: Gesture = { type: "pointer", touch: false, pointer: { kind: "click", button: "left", path: [{ x: 30, y: 130, offsetMs: 0 }] } };
    engine.dispatchGesture({ gesture: click, tab: background });
    expect(activeOf(engine, background)).toBe(true);
    expect(engine.inputEvents.at(-1)).toMatchObject({ type: "gesture", ref: `${background}:e3`, tab: background });
  });

  it("a read or a navigation leaves a background tab in the background", () => {
    const { engine, background } = withBackground();
    engine.snapshot({ tab: background });
    engine.navigate({ url: "https://example.com/next", tab: background });
    engine.evaluate({ script: "1", tab: background });
    expect(activeOf(engine, background)).toBe(false);
  });

  it("a failed action leaves a background tab in the background", () => {
    const { engine, background } = withBackground();
    expect(codeOf(() => engine.click({ ref: "missing", humanInput: true, tab: background }))).toBe("no_such_ref");
    expect(activeOf(engine, background)).toBe(false);
  });
});

describe("one window, one lane", () => {
  const click: Gesture = { type: "pointer", touch: false, pointer: { kind: "click", button: "left", path: [{ x: 30, y: 130, offsetMs: 0 }] } };

  // An engine whose gestures play for 40 ms, on the upload page, with a
  // background tab in the launch window and a tab in a window of its own.
  function playing(): { engine: FakeEngine; first: string; background: string; windowed: string } {
    const engine = new FakeEngine({ gestureMs: 40 });
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    engine.navigate({ url: UPLOAD_URL });
    const first = engine.listTabs().tabs[0]?.id ?? "";
    const background = engine.newTab({ url: UPLOAD_URL, window: false }).tab.id;
    const windowed = engine.newTab({ url: UPLOAD_URL, window: true }).tab.id;
    return { engine, first, background, windowed };
  }

  function activeOf(engine: FakeEngine, id: string): boolean | undefined {
    return engine.listTabs().tabs.find((tab) => tab.id === id)?.active;
  }

  it("refuses input to a second tab of a window while the first plays, and keeps the first active", async () => {
    const { engine, first, background } = playing();
    const played = engine.dispatchGesture({ gesture: click, tab: first });
    expect(codeOf(() => engine.dispatchGesture({ gesture: click, tab: background }))).toBe("gesture_in_progress");
    expect(codeOf(() => engine.click({ ref: `${background}:e3`, humanInput: false, tab: background }))).toBe("gesture_in_progress");
    expect(codeOf(() => engine.dropFiles({ ref: `${background}:e10`, paths: [photo], path: [], tab: background }))).toBe(
      "gesture_in_progress",
    );
    expect(activeOf(engine, first)).toBe(true);
    await expect(played).resolves.toEqual({ ok: true });
    expect(engine.inputEvents.map((event) => event.tab)).toEqual([first]);
  });

  it("plays gestures in two windows at the same time", async () => {
    const { engine, first, windowed } = playing();
    const both = [
      engine.dispatchGesture({ gesture: click, tab: first }),
      engine.dropFiles({ ref: `${windowed}:e10`, paths: [photo], path: [], tab: windowed }),
    ];
    await expect(Promise.all(both)).resolves.toEqual([{ ok: true }, { ok: true }]);
    expect(nodeValue(engine, `${windowed}:e10`, windowed)).toBe("photo.png");
  });

  it("fails a gesture with tab_hidden when the person switches tabs, and sends it nothing", async () => {
    const { engine, first, background } = playing();
    const hidden = engine.dispatchGesture({ gesture: click, tab: first });
    engine.switchTab(background);
    await expect(hidden).rejects.toMatchObject({ code: "tab_hidden" });
    expect(engine.inputEvents).toEqual([]);
    await expect(engine.dispatchGesture({ gesture: click, tab: background })).resolves.toEqual({ ok: true });
  });

  it("fails a screenshot of a background tab with tab_hidden and leaves it in the background", () => {
    const { engine, background } = playing();
    expect(codeOf(() => engine.screenshot({ tab: background }))).toBe("tab_hidden");
    expect(activeOf(engine, background)).toBe(false);
    expect(engine.screenshot({}).format).toBe("png");
  });
});

describe("per-tab state", () => {
  it("a ref from one tab fails with no_such_ref on another tab", () => {
    const engine = launched();
    const { tab } = engine.newTab({ url: "https://example.com", window: true });
    const refs = engine.snapshot({ tab: tab.id }).elements.map((element) => element.ref);
    expect(refs).toEqual([`${tab.id}:e1`, `${tab.id}:e2`, `${tab.id}:e3`, `${tab.id}:e4`]);
    const first = engine.listTabs().tabs[0]?.id;
    expect(codeOf(() => engine.click({ ref: "e3", humanInput: true, tab: tab.id }))).toBe("no_such_ref");
    expect(codeOf(() => engine.click({ ref: `${tab.id}:e3`, humanInput: true, tab: first }))).toBe("no_such_ref");
  });

  it("a tab keeps its ref prefix across navigations", () => {
    const engine = launched();
    const { tab } = engine.newTab({ window: true });
    engine.navigate({ url: UPLOAD_URL, tab: tab.id });
    expect(engine.snapshot({ tab: tab.id }).elements.at(-1)?.ref).toBe(`${tab.id}:e11`);
  });

  it("a file selection armed for one tab leaves a chooser that another tab opens at the normal dialog", () => {
    const engine = launched();
    engine.navigate({ url: UPLOAD_URL });
    const first = engine.listTabs().tabs[0]?.id ?? "";
    const { tab } = engine.newTab({ url: UPLOAD_URL, window: true });
    engine.armFileChooser({ paths: [photo], tab: first });
    engine.click({ ref: `${tab.id}:e5`, humanInput: true, tab: tab.id });
    expect(nodeValue(engine, `${tab.id}:e6`, tab.id)).toBeUndefined();
    expect(engine.fileChooserOutcome({ waitMs: 0, tab: tab.id })).toEqual({ state: "expired" });
    engine.click({ ref: "e5", humanInput: true, tab: first });
    expect(nodeValue(engine, "e6", first)).toBe("photo.png");
    expect(engine.fileChooserOutcome({ waitMs: 0, tab: first })).toEqual({ state: "consumed", files: [{ name: "photo.png", size: 1234 }] });
  });

  it("console and network messages of one tab stay out of another tab's buffers", () => {
    const engine = launched();
    const { tab } = engine.newTab({ window: true });
    engine.navigate({ url: "https://example.com/a", tab: tab.id });
    const first = engine.listTabs().tabs[0]?.id;
    expect(engine.readConsole({ tab: first }).messages).toEqual([]);
    expect(engine.readNetwork({ tab: first }).requests).toEqual([]);
    expect(engine.readConsole({ tab: tab.id }).messages.map((message) => message.text)).toEqual(["navigated to https://example.com/a"]);
    expect(engine.readNetwork({ tab: tab.id }).requests.map((request) => request.url)).toEqual(["https://example.com/a"]);
  });

  it("a drop on one tab fills only that tab's drop zone", () => {
    const engine = launched();
    engine.navigate({ url: UPLOAD_URL });
    const { tab } = engine.newTab({ url: UPLOAD_URL, window: true });
    engine.dropFiles({ ref: `${tab.id}:e10`, paths: [photo], path: [], tab: tab.id });
    expect(nodeValue(engine, `${tab.id}:e10`, tab.id)).toBe("photo.png");
    expect(nodeValue(engine, "e10", engine.listTabs().tabs[0]?.id)).toBeUndefined();
  });

  it("closing a tab clears its armed file selection", () => {
    const engine = launched();
    const { tab } = engine.newTab({ url: UPLOAD_URL, window: true });
    engine.armFileChooser({ paths: [photo], tab: tab.id });
    engine.closeTab({ tab: tab.id });
    expect(codeOf(() => engine.fileChooserOutcome({ waitMs: 0, tab: tab.id }))).toBe("no_such_tab");
  });
});

describe("page state per tab", () => {
  const FRAMES_URL = "https://example.com/frames";
  const FORM_URL = "https://example.com/form";

  it("lists and reaches the frames of the named tab only, with frame ids no other tab holds", async () => {
    const engine = launched();
    const { tab } = engine.newTab({ url: FRAMES_URL, window: false });
    const frames = engine.listFrames({ tab: tab.id }).frames;
    expect(frames.map((frame) => frame.url)).toEqual([FRAMES_URL, CHALLENGE_FRAME_URL, "https://example.com/frames/inner"]);
    expect(frames.map((frame) => frame.frameId)).not.toContain("f1");
    expect(engine.listFrames().frames.map((frame) => frame.frameId)).toEqual(["f1"]);
    const child = frames[1]?.frameId ?? "";
    expect((await engine.evaluate({ script: "location.href", frameId: child, tab: tab.id })).json).toBe(CHALLENGE_FRAME_URL);
    expect(codeOf(() => engine.evaluate({ script: "1", frameId: child }))).toBe("no_such_frame");
    expect(engine.readFrameEvents({ tab: tab.id }).events.some((event) => event.kind === "attached")).toBe(true);
    expect(engine.readFrameEvents({}).events).toEqual([]);
  });

  it("captures the requests of the named tab only", () => {
    const engine = launched();
    const { tab } = engine.newTab({ window: false });
    engine.startNetworkCapture({ tab: tab.id });
    engine.navigate({ url: "https://example.com/one" });
    engine.navigate({ url: "https://example.com/two", tab: tab.id });
    const read = engine.readCapturedRequests({ tab: tab.id });
    expect(read.requests.map((request) => request.url)).toEqual(["https://example.com/two"]);
    expect(engine.readResponseBody({ requestId: read.requests[0]?.requestId ?? "", tab: tab.id }).eof).toBe(true);
    expect(codeOf(() => engine.readCapturedRequests({}))).toBe("capture_not_started");
    expect(engine.readLoadState({ tab: tab.id }).url).toBe("https://example.com/two");
    expect(engine.readLoadState().url).toBe("https://example.com/one");
  });

  it("matches a response wait on its own tab only", async () => {
    const engine = launched();
    const { tab } = engine.newTab({ window: false });
    const { waitId } = engine.armResponseWait({ url: "https://example.com/two", tab: tab.id });
    engine.navigate({ url: "https://example.com/two" });
    expect(codeOf(() => engine.responseWaitOutcome({ waitId, waitMs: 0 }))).toBe("no_such_wait");
    engine.navigate({ url: "https://example.com/two", tab: tab.id });
    const outcome = await engine.responseWaitOutcome({ waitId, waitMs: 1000, tab: tab.id });
    expect(outcome.request.url).toBe("https://example.com/two");
  });

  it("keeps the dialog policy and history of each tab apart", () => {
    const engine = launched();
    const first = engine.listTabs().tabs[0]?.id;
    const { tab } = engine.newTab({ url: FORM_URL, window: false });
    engine.navigate({ url: FORM_URL });
    engine.setDialogPolicy({ action: "dismiss", minDelayMs: 0, maxDelayMs: 0, tab: tab.id });
    engine.click({ ref: `${tab.id}:e12`, humanInput: false, tab: tab.id });
    engine.click({ ref: "e12", humanInput: false, tab: first });
    expect(engine.readDialogs({ tab: tab.id }).dialogs.map((dialog) => dialog.outcome)).toEqual(["dismissed"]);
    expect(engine.readDialogs({ tab: first }).dialogs.map((dialog) => dialog.outcome)).toEqual(["pending"]);
  });

  it("shares one cookie store across tabs", () => {
    const engine = launched();
    const { tab } = engine.newTab({ window: false });
    engine.setCookies({ cookies: [{ name: "sid", value: "1", url: "https://example.com/" }] });
    engine.startNetworkCapture({ tab: tab.id });
    engine.navigate({ url: "https://example.com/two", tab: tab.id });
    const [request] = engine.readCapturedRequests({ tab: tab.id }).requests;
    const cookie = request?.rawRequestHeaders?.find((entry) => entry.name.toLowerCase() === "cookie");
    expect(cookie?.value).toBe("sid=1");
    expect(engine.clearCookies({ name: "sid" }).removed).toBe(1);
  });
});

describe("popup", () => {
  const OPENER_URL = "https://example.com/opener";

  it("a click on a target=_blank link opens an active default tab in the opener's window", () => {
    const engine = launched();
    const { tab: other } = engine.newTab({ url: "https://example.com/other", window: true });
    const [opener] = engine.listTabs().tabs;
    engine.navigate({ url: OPENER_URL, tab: opener?.id });
    engine.click({ ref: "e5", humanInput: true, tab: opener?.id });
    const tabs = engine.listTabs().tabs;
    expect(tabs.map((tab) => tab.id)).toEqual([opener?.id, other.id, "tab-3"]);
    expect(tabs[2]).toMatchObject({ url: "https://example.com/popup", windowId: opener?.windowId, active: true, default: true });
    expect(tabs[0]).toMatchObject({ url: OPENER_URL, active: false, default: false });
    expect(engine.snapshot().url).toBe("https://example.com/popup");
  });

  it("a pointer gesture on the link opens the popup too", () => {
    const engine = launched();
    engine.navigate({ url: OPENER_URL });
    const path = [{ x: 30, y: 226, offsetMs: 0 }];
    engine.dispatchGesture({ gesture: { type: "pointer", touch: false, pointer: { kind: "click", button: "left", path } } });
    expect(engine.listTabs().tabs.map((tab) => tab.url)).toEqual([OPENER_URL, "https://example.com/popup"]);
  });

  it("the link renders with target=_blank", async () => {
    const engine = launched();
    engine.navigate({ url: OPENER_URL });
    const script = "document.querySelector('a[target=_blank]')?.getAttribute('href')";
    expect((await engine.evaluate({ script })).json).toBe("/popup");
  });
});

describe("tabs over the socket", () => {
  it("carries listTabs, newTab, closeTab and the tab param", async () => {
    const socketDir = mkdtempSync(join(tmpdir(), "antidetect-fake-tabs-"));
    const socketPath = join(socketDir, "engine.sock");
    const server: net.Server = await createEngineServer(makeHandlers(new FakeEngine()), socketPath);
    const client = await connectEngineClient(socketPath);
    try {
      await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/socket-tabs" });
      const { tab } = await client.call("newTab", { url: "https://example.com/two", window: false });
      expect((await client.call("listTabs", {})).tabs).toHaveLength(2);
      expect((await client.call("snapshot", { tab: tab.id })).url).toBe("https://example.com/two");
      await expect(client.call("snapshot", { tab: "tab-404" })).rejects.toThrowError(/no open tab tab-404/);
      expect(await client.call("closeTab", { tab: tab.id })).toEqual({ ok: true });
      expect((await client.call("listTabs", {})).tabs).toHaveLength(1);
    } finally {
      await client.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(socketDir, { recursive: true, force: true });
    }
  });
});
