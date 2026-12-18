// A fake reCAPTCHA tab for the grid driver tests: the host page, the anchor
// frame and the grid frame are jsdom documents that keep their DOM across
// calls, so a click can change the grid. evaluate runs the script in the
// frame's document. jsdom has no layout, so data-box="x y width height" gives
// an element its box in its frame. No window, no engine, no network.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { defaultSolverSettings, type Box, type EvaluateWorld, type FrameInfo, type ScreenshotParams } from "@antidetect/contracts";
import type { AutomationClient } from "@antidetect/engine-host";
import type { WarmupClock } from "../../../src/warmup/clock.ts";
import type { Challenge, SolverContext } from "../../../src/solvers/types.ts";
import type { GridAnswerSource, GridAsk, GridReply } from "../../../src/solvers/puzzle/types.ts";

interface DomNode {
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
}
interface DomElement extends DomNode {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  querySelector(selector: string): DomElement | null;
  classList: { add(name: string): void; remove(name: string): void; toggle(name: string): boolean };
  style: { display: string };
}
interface DomDocument {
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
}
interface DomWindow {
  eval(script: string): unknown;
  document: DomDocument;
  Element: { prototype: object };
  HTMLImageElement: { prototype: object };
}
interface JsdomModule {
  JSDOM: new (html: string, options: { runScripts: "outside-only"; url: string }) => { window: DomWindow };
}

// jsdom is a dependency of the fake engine, so it resolves from there.
const fakeEngineEntry = createRequire(import.meta.url).resolve("@antidetect/fake-engine");
const { JSDOM } = createRequire(fakeEngineEntry)("jsdom") as JsdomModule;
const FIXTURES = join(import.meta.dirname, "../../fixtures/solvers");

export interface Point {
  x: number;
  y: number;
}

export const TAB = "tab-1";
export const PAGE = "https://shop.example/checkout";
export const SITE_KEY = "6LcFixtureSiteKey00000000000000000000000"; // fake key: publish-audit: allow, gitleaks:allow
export const VIEWPORT: Box = { x: 0, y: 0, width: 1280, height: 800 };
const ANCHOR_URL = `https://www.google.com/recaptcha/api2/anchor?ar=1&k=${SITE_KEY}&co=aHR0cHM6Ly9zaG9wLmV4YW1wbGU6NDQz&hl=en&v=fixture&size=normal`;
const GRID_URL = `https://www.google.com/recaptcha/api2/bframe?hl=en&v=fixture&k=${SITE_KEY}`;
const HOST_HTML = '<!doctype html><form><div class="g-recaptcha"></div><textarea id="g-recaptcha-response" name="g-recaptcha-response"></textarea></form>';
const ANCHOR_HTML = '<!doctype html><span id="recaptcha-anchor" role="checkbox" aria-checked="false"></span>';
export const ERROR_LINES = ["rc-imageselect-error-select-more", "rc-imageselect-error-dynamic-more", "rc-imageselect-error-select-something", "rc-imageselect-incorrect-response"];

function boxAttribute(element: DomNode): Box {
  const parts = (element.getAttribute("data-box") ?? "").split(/\s+/).filter(Boolean).map(Number);
  if (parts.length !== 4) return { x: 0, y: 0, width: 0, height: 0 };
  const [x, y, width, height] = parts as [number, number, number, number];
  return { x, y, width, height };
}

// A document with data-box layout and images that count as loaded unless they carry data-loading.
function documentOf(html: string, url: string): DomWindow {
  const { window } = new JSDOM(html, { runScripts: "outside-only", url });
  Object.defineProperty(window.Element.prototype, "getBoundingClientRect", {
    value(this: DomNode) {
      const box = boxAttribute(this);
      return { ...box, top: box.y, left: box.x, right: box.x + box.width, bottom: box.y + box.height };
    },
  });
  Object.defineProperty(window.HTMLImageElement.prototype, "complete", {
    get(this: DomNode) {
      return !this.hasAttribute("data-loading");
    },
  });
  Object.defineProperty(window.HTMLImageElement.prototype, "naturalWidth", {
    get(this: DomNode) {
      return this.hasAttribute("data-loading") ? 0 : 300;
    },
  });
  return window;
}

export const inside = (point: Point, box: Box): boolean => point.x >= box.x && point.y >= box.y && point.x <= box.x + box.width && point.y <= box.y + box.height;

export type GridTarget = { kind: "tile"; tile: number } | { kind: "verify" } | { kind: "reload" } | { kind: "checkbox" } | { kind: "other" };

export type TabCall =
  | { method: "clickAt"; point: Point; target: GridTarget }
  | { method: "screenshot"; params: ScreenshotParams; atMs: number }
  | { method: "evaluate"; frameId: string | undefined; script: string; world: EvaluateWorld };

export class FakeRecaptchaTab {
  readonly calls: TabCall[] = [];
  gridShown = true;
  gridBox: Box = { x: 200, y: 60, width: 400, height: 580 };
  anchorBox: Box = { x: 20, y: 700, width: 304, height: 78 };
  navigationCount = 1;
  url = PAGE;
  // Runs after each click on a grid or anchor target, after the default tile toggle.
  onClick: ((target: GridTarget) => void) | undefined;
  private host = documentOf(HOST_HTML, PAGE);
  private anchor = documentOf(ANCHOR_HTML, ANCHOR_URL);
  private grid: DomWindow;
  // Tile pictures that finish loading at a clock time.
  private loads: Array<{ tile: number; atMs: number }> = [];

  constructor(
    readonly clock: WarmupClock,
    fixture = "recaptcha-grid-33.html",
  ) {
    this.grid = this.gridOf(fixture);
  }

  private gridOf(fixture: string): DomWindow {
    return documentOf(readFileSync(join(FIXTURES, fixture), "utf8"), GRID_URL);
  }

  /** Put another fixture in the grid frame, such as the block page. */
  showFixture(fixture: string): void {
    this.grid = this.gridOf(fixture);
  }

  private cells() {
    return Array.from(this.grid.document.querySelectorAll("td.rc-imageselect-tile"));
  }

  tileBoxInPage(tile: number): Box {
    const cell = this.cells()[tile - 1];
    if (cell === undefined) throw new Error(`the fixture grid has no tile ${tile}`);
    const box = boxAttribute(cell);
    return { x: this.gridBox.x + box.x, y: this.gridBox.y + box.y, width: box.width, height: box.height };
  }

  inPage(selector: string): Box {
    const node = this.grid.document.querySelector(selector);
    if (node === null) throw new Error(`the fixture grid has no ${selector}`);
    const box = boxAttribute(node);
    return { x: this.gridBox.x + box.x, y: this.gridBox.y + box.y, width: box.width, height: box.height };
  }

  check(): void {
    this.anchor.document.querySelector("#recaptcha-anchor")!.setAttribute("aria-checked", "true");
    this.gridShown = false;
  }

  showError(name: string): void {
    this.grid.document.querySelector(`.${name}`)!.style.display = "";
  }

  hideErrors(): void {
    for (const name of ERROR_LINES) this.grid.document.querySelector(`.${name}`)!.style.display = "none";
  }

  /** Swap a tile's picture with a fade, as a dynamic grid does; it loads after loadMs. */
  replaceTile(tile: number, src: string, loadMs: number): void {
    const cell = this.cells()[tile - 1]!;
    cell.classList.add("rc-imageselect-dynamic-selected");
    const image = cell.querySelector("img")!;
    image.setAttribute("src", src);
    image.setAttribute("data-loading", "");
    this.loads.push({ tile, atMs: this.clock.now().getTime() + loadMs });
  }

  /** A new picture in every tile, as after a wrong answer. */
  newRound(src: string): void {
    for (const cell of this.cells()) {
      cell.classList.remove("rc-imageselect-tileselected");
      cell.querySelector("img")!.setAttribute("src", src);
    }
  }

  private finishLoads(): void {
    const now = this.clock.now().getTime();
    for (const load of this.loads.filter((entry) => entry.atMs <= now)) {
      const cell = this.cells()[load.tile - 1]!;
      cell.classList.remove("rc-imageselect-dynamic-selected");
      cell.querySelector("img")!.removeAttribute("data-loading");
    }
    this.loads = this.loads.filter((entry) => entry.atMs > now);
  }

  private targetAt(point: Point): GridTarget {
    // The grid frame sits above the page and the anchor.
    if (!this.gridShown || !inside(point, this.gridBox)) return inside(point, this.anchorBox) ? { kind: "checkbox" } : { kind: "other" };
    const tile = this.cells().findIndex((_, index) => inside(point, this.tileBoxInPage(index + 1)));
    if (tile !== -1) return { kind: "tile", tile: tile + 1 };
    if (inside(point, this.inPage("#recaptcha-verify-button"))) return { kind: "verify" };
    if (inside(point, this.inPage("#recaptcha-reload-button"))) return { kind: "reload" };
    return { kind: "other" };
  }

  private click(point: Point): void {
    const target = this.targetAt(point);
    this.calls.push({ method: "clickAt", point, target });
    if (target.kind === "tile") {
      this.cells()[target.tile - 1]!.classList.toggle("rc-imageselect-tileselected");
      this.hideErrors();
    }
    this.onClick?.(target);
  }

  frames(): FrameInfo[] {
    const frame = (frameId: string, url: string, visible: boolean, box: Box): FrameInfo => ({ frameId, parentFrameId: "f1", url, name: "", origin: "https://www.google.com", isOOPIF: true, visible, loadState: "load", box });
    const main: FrameInfo = { frameId: "f1", url: PAGE, name: "", origin: "https://shop.example", isOOPIF: false, visible: true, loadState: "load", box: VIEWPORT };
    return [main, frame("a1", ANCHOR_URL, true, this.anchorBox), frame("b1", GRID_URL, this.gridShown, this.gridBox)];
  }

  clicks(): Array<{ point: Point; target: GridTarget }> {
    return this.calls.flatMap((call) => (call.method === "clickAt" ? [{ point: call.point, target: call.target }] : []));
  }

  screenshots(): ScreenshotParams[] {
    return this.calls.flatMap((call) => (call.method === "screenshot" ? [call.params] : []));
  }

  gridScripts(): string[] {
    return this.calls.flatMap((call) => (call.method === "evaluate" && call.frameId === "b1" ? [call.script] : []));
  }

  client(): AutomationClient {
    let shots = 0;
    const windows: Record<string, DomWindow> = { a1: this.anchor };
    const client = {
      direct: async (method: string) => {
        if (method === "listFrames") return { frames: this.frames() };
        if (method === "readLoadState") return { navigationCount: this.navigationCount, url: this.url, phase: "load", idle: true };
        throw new Error(`the fake reCAPTCHA tab has no ${method}`);
      },
      evaluate: async (script: string, world: EvaluateWorld, options: { frameId?: string } = {}) => {
        this.calls.push({ method: "evaluate", frameId: options.frameId, script, world });
        this.finishLoads();
        const window = options.frameId === undefined ? this.host : options.frameId === "b1" ? this.grid : windows[options.frameId];
        if (window === undefined) throw new Error(`the fake reCAPTCHA tab has no frame ${options.frameId}`);
        return { kind: "script", world, ok: true, json: JSON.parse(JSON.stringify(window.eval(script))) };
      },
      screenshot: async (params: ScreenshotParams) => {
        this.calls.push({ method: "screenshot", params, atMs: this.clock.now().getTime() });
        shots += 1;
        if (params.clip === undefined) throw new Error("the fake reCAPTCHA tab shoots only a clip");
        return { format: "png", width: params.clip.width, height: params.clip.height, dataBase64: `shot-${shots}` };
      },
      mouseMove: async () => undefined,
      clickAt: async (point: Point) => this.click(point),
    };
    return client as unknown as AutomationClient;
  }
}

export class ScriptedGridSource implements GridAnswerSource {
  readonly asks: Array<GridAsk & { atMs: number }> = [];

  constructor(
    private readonly replies: GridReply[],
    private readonly clock: WarmupClock,
  ) {}

  async answerGrid(ask: GridAsk): Promise<GridReply> {
    this.asks.push({ ...ask, atMs: this.clock.now().getTime() });
    const reply = this.replies.shift();
    if (reply === undefined) throw new Error("the scripted grid source has no reply left");
    return reply;
  }
}

export const tiles = (list: number[], costCents = 0.1): GridReply => ({ status: "tiles", tiles: list, costCents });
export const unsupported = (costCents = 0): GridReply => ({ status: "unsupported", costCents });

export function recaptchaContext(tab: FakeRecaptchaTab, clock: WarmupClock): SolverContext & { log: { lines: string[] } } {
  const lines: string[] = [];
  let seed = 0.37;
  return {
    automation: tab.client(),
    tabId: TAB,
    profileId: "profile-1",
    signal: new AbortController().signal,
    clock,
    random: () => {
      seed = (seed * 9301 + 0.49297) % 1;
      return seed;
    },
    proxy: undefined,
    userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
    settings: defaultSolverSettings(),
    log: { lines, info: (message: string) => void lines.push(message), warn: (message: string) => void lines.push(message) },
  } as SolverContext & { log: { lines: string[] } };
}

export function recaptchaChallenge(extra: Partial<Challenge> = {}): Challenge {
  return { kind: "recaptcha-v2", tabId: TAB, host: "shop.example", pageUrl: PAGE, frameId: "a1", siteKey: SITE_KEY, options: { invisible: false, enterprise: false }, ...extra };
}
