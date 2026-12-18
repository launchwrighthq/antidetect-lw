// A scripted tab for the built-in solver, delivery and success tests. Each
// document is one jsdom window that keeps its DOM across calls, so a delivery
// script and the page's own callback both leave traces a test can read. An
// element's box comes from its data-box="x,y,width,height" attribute. A click
// focuses and clicks the element under the point, and the hit stack puts a
// later element above an earlier one. Typing edits the focused
// field. jsdom loads through the fake engine package, which depends on it.

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  defaultSolverSettings,
  type Cookie,
  type CookieInput,
  type EvaluateResult,
  type EvaluateWorld,
  type FrameInfo,
  type KeyModifier,
  type LoadState,
  type ScreenshotParams,
  type SolverSettings,
} from "@antidetect/contracts";
import { EngineCallError, type AutomationClient } from "@antidetect/engine-host";
import type { WarmupClock } from "../../../src/warmup/clock.ts";
import { createSeededRandom } from "../../../src/warmup/seededRandom.ts";
import type { Challenge, SolverContext } from "../../../src/solvers/types.ts";

interface JsdomWindow {
  eval(script: string): unknown;
  close(): void;
}

interface JsdomModule {
  JSDOM: new (html: string, options: { runScripts: "dangerously"; url: string; pretendToBeVisual: boolean }) => { window: JsdomWindow };
}

const fakeEnginePackage = fileURLToPath(new URL("../../../../../engine/fake-engine/package.json", import.meta.url));
const { JSDOM } = createRequire(fakeEnginePackage)("jsdom") as JsdomModule;

const LAYOUT_SCRIPT = `(() => {
  const zero = { x: 0, y: 0, width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0 };
  Element.prototype.getBoundingClientRect = function () {
    const box = this.getAttribute("data-box");
    if (box === null) return zero;
    const [x, y, width, height] = box.split(",").map(Number);
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height };
  };
  document.elementsFromPoint = (x, y) => Array.from(document.querySelectorAll("[data-box]")).filter((node) => {
    const r = node.getBoundingClientRect();
    return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
  }).reverse();
  window.elementAtPoint = (x, y) => {
    let hit = null;
    for (const node of document.querySelectorAll("[data-box]")) {
      const r = node.getBoundingClientRect();
      if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) hit = node;
    }
    return hit;
  };
})()`;

export function openDocument(html: string, url: string): JsdomWindow {
  const window = new JSDOM(html, { runScripts: "dangerously", url, pretendToBeVisual: true }).window;
  window.eval(LAYOUT_SCRIPT);
  return window;
}

export interface Point {
  x: number;
  y: number;
}

export const TAB = "tab-1";
const MAIN_FRAME = "f1";

// The engine calls of the scripted tab, in order.
export type TabCall =
  | { method: "evaluate"; world: EvaluateWorld; frameId: string | undefined; script: string }
  | { method: "mouseMove" | "clickAt"; point: Point }
  | { method: "scroll"; deltaY: number }
  | { method: "keyboardType"; text: string }
  | { method: "keyboardPress"; key: string; modifiers: KeyModifier[] }
  | { method: "setCookies"; cookies: CookieInput[] }
  | { method: "goHistory"; action: string }
  | { method: "screenshot"; params: ScreenshotParams };

export class ScriptedTab {
  top: JsdomWindow;
  readonly frameWindows = new Map<string, JsdomWindow>();
  childFrames: FrameInfo[] = [];
  readonly calls: TabCall[] = [];
  cookies: Cookie[] = [];
  loadState: LoadState;
  screenshotError: string | undefined;
  // Runs after each click, with the point, before the click result returns.
  onClick: ((point: Point) => void) | undefined;
  // Runs after each wheel turn, with its vertical distance.
  onScroll: ((deltaY: number) => void) | undefined;
  // Runs on each listFrames and readLoadState, so a test can change the page over time.
  onRead: (() => void) | undefined;

  constructor(
    html: string,
    readonly url: string,
  ) {
    this.top = openDocument(html, url);
    this.loadState = { navigationCount: 1, url, phase: "load", idle: true };
  }

  addFrame(frame: Omit<FrameInfo, "parentFrameId" | "origin" | "isOOPIF" | "loadState" | "name"> & Partial<FrameInfo>, html = "<body></body>"): void {
    this.childFrames.push({ parentFrameId: MAIN_FRAME, origin: new URL(frame.url).origin, isOOPIF: true, loadState: "load", name: "", ...frame });
    this.frameWindows.set(frame.frameId, openDocument(html, frame.url));
  }

  navigate(url: string, html = "<body></body>"): void {
    this.top = openDocument(html, url);
    this.loadState = { ...this.loadState, navigationCount: this.loadState.navigationCount + 1, url };
  }

  // Runs a script in the top document and returns its value as JSON.
  read(script: string): unknown {
    return JSON.parse(JSON.stringify(this.top.eval(script) ?? null));
  }

  frames(): FrameInfo[] {
    this.onRead?.();
    const main: FrameInfo = { frameId: MAIN_FRAME, url: this.loadState.url, name: "", origin: new URL(this.loadState.url).origin, isOOPIF: false, visible: true, loadState: "load", box: { x: 0, y: 0, width: 1280, height: 800 } };
    return [main, ...this.childFrames];
  }

  clicks(): Point[] {
    return this.calls.flatMap((call) => (call.method === "clickAt" ? [call.point] : []));
  }

  evaluations(): Extract<TabCall, { method: "evaluate" }>[] {
    return this.calls.flatMap((call) => (call.method === "evaluate" ? [call] : []));
  }

  private evaluate(script: string, world: EvaluateWorld = "isolated", options: { frameId?: string } = {}): EvaluateResult {
    this.calls.push({ method: "evaluate", world, frameId: options.frameId, script });
    let window = this.top;
    if (options.frameId !== undefined && options.frameId !== MAIN_FRAME) {
      const frame = this.frameWindows.get(options.frameId);
      if (frame === undefined || !this.childFrames.some((info) => info.frameId === options.frameId)) {
        throw new EngineCallError("no_such_frame", `no frame ${options.frameId}`);
      }
      window = frame;
    }
    try {
      return { kind: "script", world, ok: true, json: JSON.parse(JSON.stringify(window.eval(script) ?? null)) };
    } catch (error) {
      return { kind: "script", world, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  private click(point: Point): void {
    this.calls.push({ method: "clickAt", point });
    this.top.eval(`(() => { const node = window.elementAtPoint(${point.x}, ${point.y}); if (node) { if (node.focus) node.focus(); node.click(); } })()`);
    this.onClick?.(point);
  }

  private direct(method: string, params: Record<string, unknown>): unknown {
    switch (method) {
      case "listFrames":
        return { frames: this.frames() };
      case "readLoadState":
        this.onRead?.();
        return this.loadState;
      case "setCookies": {
        const cookies = params.cookies as CookieInput[];
        this.calls.push({ method: "setCookies", cookies });
        for (const input of cookies) {
          this.cookies.push({ name: input.name, value: input.value, domain: input.domain ?? "", path: input.path ?? "/", expires: -1, httpOnly: input.httpOnly ?? false, secure: input.secure ?? false, sameSite: input.sameSite ?? "Lax" });
        }
        return { results: cookies.map((input) => ({ name: input.name, domain: input.domain ?? "", path: input.path ?? "/", ok: true })) };
      }
      case "goHistory":
        this.calls.push({ method: "goHistory", action: params.action as string });
        this.loadState = { ...this.loadState, navigationCount: this.loadState.navigationCount + 1 };
        return { url: this.loadState.url };
      default:
        throw new Error(`the scripted tab has no ${method}`);
    }
  }

  client(): AutomationClient {
    const client = {
      evaluate: async (script: string, world?: EvaluateWorld, options?: { frameId?: string }) => this.evaluate(script, world, options),
      direct: async (method: string, params: Record<string, unknown>) => this.direct(method, params),
      getCookies: async () => this.cookies.map((cookie) => ({ ...cookie })),
      mouseMove: async (point: Point) => void this.calls.push({ method: "mouseMove", point }),
      clickAt: async (point: Point) => this.click(point),
      scroll: async (_deltaX: number, deltaY: number) => {
        this.calls.push({ method: "scroll", deltaY });
        this.onScroll?.(deltaY);
      },
      keyboardPress: async (key: string, options: { modifiers?: KeyModifier[] } = {}) => {
        this.calls.push({ method: "keyboardPress", key, modifiers: options.modifiers ?? [] });
        if (key === "a" && (options.modifiers ?? []).length > 0) this.top.eval("document.activeElement && document.activeElement.select && document.activeElement.select()");
      },
      keyboardType: async (text: string) => {
        this.calls.push({ method: "keyboardType", text });
        this.top.eval(`(() => {
          const field = document.activeElement;
          if (!field || !("value" in field)) return;
          const start = field.selectionStart ?? field.value.length;
          const end = field.selectionEnd ?? field.value.length;
          field.value = field.value.slice(0, start) + ${JSON.stringify(text)} + field.value.slice(end);
        })()`);
      },
      screenshot: async (params: ScreenshotParams) => {
        this.calls.push({ method: "screenshot", params });
        if (this.screenshotError !== undefined) throw new EngineCallError(this.screenshotError, `screenshot failed: ${this.screenshotError}`);
        return { format: "png", width: params.clip?.width ?? 0, height: params.clip?.height ?? 0, dataBase64: "c2hvdA==" };
      },
    };
    return client as unknown as AutomationClient;
  }
}

// A clock whose sleep moves the time at once, so a 20 s wait takes no real time.
export function instantClock(start = new Date("2026-12-02T10:00:00Z")): WarmupClock & { elapsedMs(): number } {
  let nowMs = start.getTime();
  return {
    now: () => new Date(nowMs),
    async sleep(ms, signal) {
      signal?.throwIfAborted();
      nowMs += Math.max(0, ms);
    },
    elapsedMs: () => nowMs - start.getTime(),
  };
}

export interface TestLog {
  info(message: string): void;
  warn(message: string): void;
  lines: string[];
}

export function testLog(): TestLog {
  const lines: string[] = [];
  return { lines, info: (message) => void lines.push(message), warn: (message) => void lines.push(message) };
}

export function solverContext(tab: ScriptedTab, overrides: Partial<SolverContext> & { settings?: SolverSettings } = {}): SolverContext & { log: TestLog; clock: ReturnType<typeof instantClock> } {
  const random = createSeededRandom("solve-tests");
  return {
    automation: tab.client(),
    tabId: TAB,
    profileId: "profile-1",
    signal: new AbortController().signal,
    clock: instantClock(),
    random: () => random.next(),
    proxy: undefined,
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36", // publish-audit: allow version string
    settings: defaultSolverSettings(),
    log: testLog(),
    ...overrides,
  } as SolverContext & { log: TestLog; clock: ReturnType<typeof instantClock> };
}

export function challengeOf(kind: Challenge["kind"], url: string, extra: Partial<Challenge> = {}): Challenge {
  return { kind, tabId: TAB, host: new URL(url).hostname, pageUrl: url, options: {}, ...extra };
}
