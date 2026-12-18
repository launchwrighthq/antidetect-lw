// A fake tab for the captcha detector: listFrames, listTabs and evaluate over
// the fixture pages of tests/fixtures/solvers/detect-pages.json. evaluate runs
// the script in a jsdom document of the frame's HTML fixture, as the fake
// engine does. jsdom has no layout, so data-box="x y width height" gives an
// element its box in the viewport of its frame.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Box, EvaluateResult, EvaluateWorld, FrameInfo, TabInfo } from "@antidetect/contracts";
import { EngineCallError, type AutomationClient } from "@antidetect/engine-host";
import type { DetectContext } from "../../src/solvers/types.ts";

interface DomElement {
  getAttribute(name: string): string | null;
}
interface DomWindow {
  eval(script: string): unknown;
  close(): void;
  Element: { prototype: { getBoundingClientRect: unknown } };
}
interface JsdomModule {
  JSDOM: new (html: string, options: { runScripts: "outside-only"; url: string }) => { window: DomWindow };
}

// jsdom is a dependency of the fake engine, so it resolves from there.
const fakeEngineEntry = createRequire(import.meta.url).resolve("@antidetect/fake-engine");
const { JSDOM } = createRequire(fakeEngineEntry)("jsdom") as JsdomModule;

const FIXTURES = join(import.meta.dirname, "../fixtures/solvers");
export const TAB = "tab-1";
const VIEWPORT: Box = { x: 0, y: 0, width: 1280, height: 720 };

interface FixtureFrame {
  frameId: string;
  parentFrameId?: string;
  url: string;
  html?: string;
  box?: Box;
  visible?: boolean;
}
interface FixturePage {
  title?: string;
  frames: FixtureFrame[];
}

const PAGES = JSON.parse(readFileSync(join(FIXTURES, "detect-pages.json"), "utf8")) as Record<string, FixturePage>;

export interface EvaluateCall {
  frameId?: string;
  world?: EvaluateWorld;
}

export interface FakeTabOptions {
  // Frame ids whose evaluate fails with no_such_frame, as for a frame that detached.
  detached?: string[];
  // Frame ids whose script throws.
  failing?: string[];
  signal?: AbortSignal;
}

export interface FakeTab {
  ctx: DetectContext;
  evaluates: EvaluateCall[];
  listTabsCalls: () => number;
}

function frameInfo(frame: FixtureFrame): FrameInfo {
  const info: FrameInfo = {
    frameId: frame.frameId,
    url: frame.url,
    name: "",
    origin: new URL(frame.url).origin,
    isOOPIF: frame.parentFrameId !== undefined,
    visible: frame.visible ?? true,
    loadState: "load",
  };
  if (frame.parentFrameId !== undefined) info.parentFrameId = frame.parentFrameId;
  const box = frame.parentFrameId === undefined ? VIEWPORT : frame.box;
  if (box !== undefined) info.box = box;
  return info;
}

function boxAttribute(element: DomElement): Box {
  const parts = (element.getAttribute("data-box") ?? "").split(/\s+/).filter(Boolean).map(Number);
  if (parts.length !== 4) return { x: 0, y: 0, width: 0, height: 0 };
  const [x, y, width, height] = parts as [number, number, number, number];
  return { x, y, width, height };
}

function runInFixture(frame: FixtureFrame, script: string, world: EvaluateWorld, failing: boolean): EvaluateResult {
  const html = frame.html === undefined ? "<!doctype html><title></title>" : readFileSync(join(FIXTURES, frame.html), "utf8");
  const { window } = new JSDOM(html, { runScripts: "outside-only", url: frame.url });
  window.Element.prototype.getBoundingClientRect = function rect(this: DomElement) {
    const box = boxAttribute(this);
    return { ...box, top: box.y, left: box.x, right: box.x + box.width, bottom: box.y + box.height };
  };
  try {
    if (failing) return { kind: "script", world, ok: false, error: "fixture script failure" };
    return { kind: "script", world, ok: true, json: JSON.parse(JSON.stringify(window.eval(script))) };
  } finally {
    window.close();
  }
}

export function fakeTab(name: string, options: FakeTabOptions = {}): FakeTab {
  const page = PAGES[name];
  if (page === undefined) throw new Error(`no detector fixture page named ${name}`);
  const main = page.frames[0] as FixtureFrame;
  const evaluates: EvaluateCall[] = [];
  let listTabs = 0;
  const automation = {
    direct: async (method: string, params: { tab?: string }) => {
      if (method !== "listFrames" || params.tab !== TAB) throw new Error(`the fake tab got ${method} ${JSON.stringify(params)}`);
      return { frames: page.frames.map(frameInfo) };
    },
    listTabs: async (): Promise<TabInfo[]> => {
      listTabs += 1;
      return [{ id: TAB, url: main.url, title: page.title ?? "Page", windowId: "w1", active: true, default: true }];
    },
    evaluate: async (script: string, world: EvaluateWorld, opts: { tab?: string; frameId?: string } = {}): Promise<EvaluateResult> => {
      if (opts.tab !== TAB) throw new Error(`evaluate on tab ${opts.tab}`);
      evaluates.push({ frameId: opts.frameId, world });
      const frame = opts.frameId === undefined ? main : page.frames.find((entry) => entry.frameId === opts.frameId);
      if (frame === undefined || options.detached?.includes(frame.frameId)) throw new EngineCallError("no_such_frame", `no frame ${opts.frameId}`);
      return runInFixture(frame, script, world, options.failing?.includes(frame.frameId) ?? false);
    },
  } as unknown as AutomationClient;
  const ctx: DetectContext = { automation, tabId: TAB, signal: options.signal ?? new AbortController().signal };
  return { ctx, evaluates, listTabsCalls: () => listTabs };
}
