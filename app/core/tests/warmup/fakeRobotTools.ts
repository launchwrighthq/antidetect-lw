// A scripted tool runner for the browsing robot tests. Fixture pages under
// tests/fixtures/warmup/ give each URL its snapshot elements, link read,
// frames and behavior. The runner logs every call and what each click hit, and
// the auto clock makes every sleep pass at once by moving the time forward.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Box, FrameInfo, SnapshotElement, TabInfo, WarmupPhrases, WarmupSiteList } from "@antidetect/contracts";
import type { BrowsingInput, RobotEvent } from "../../src/warmup/browsingLoop.ts";
import type { WarmupClock } from "../../src/warmup/clock.ts";
import { LINK_READ_SCRIPT, PAGE_READ_SCRIPT } from "../../src/warmup/linkRead.ts";
import { createRobotTools, type ToolRunner } from "../../src/warmup/robotTools.ts";
import { createSeededRandom } from "../../src/warmup/seededRandom.ts";

export const VIEWPORT = { width: 1280, height: 720 } as const;

// A 1x1 PNG.
export const TINY_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

export interface FixtureLink {
  href: string;
  text: string;
  target?: string;
  box: Box;
  // The robot must never click it (D7).
  forbidden?: boolean;
  // A script of the page opens the link in a new tab although target is empty.
  opensTab?: boolean;
}

export interface FixtureElement extends Partial<SnapshotElement> {
  ref: string;
  role: string;
  name: string;
  forbidden?: boolean;
  // A click on it navigates here.
  navigatesTo?: string;
}

export interface FixtureFrame {
  frameId: string;
  url: string;
  visible?: boolean;
  buttons?: string[];
}

export interface FixturePage {
  title?: string;
  redirectTo?: string;
  netError?: string;
  elements?: FixtureElement[];
  links?: FixtureLink[];
  passwordInput?: boolean;
  textBlocks?: Box[];
  frames?: FixtureFrame[];
  // press_key Enter in the search field navigates here.
  searchResults?: string;
  // The title stays "Just a moment..." for this long after the arrival, then the title applies.
  challengeMs?: number;
}

export type FixturePages = Record<string, FixturePage>;

export interface FakeCall {
  name: string;
  args: Record<string, unknown>;
  url: string;
  hit?: { kind: "link" | "element" | "frame_button"; label: string; forbidden: boolean };
}

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "warmup");

export function loadFixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, name), "utf8")) as T;
}

export function loadPages(...names: string[]): FixturePages {
  return Object.assign({}, ...names.map((name) => loadFixture<{ pages: FixturePages }>(name).pages)) as FixturePages;
}

export const fakePhrases: WarmupPhrases = loadFixture<WarmupPhrases>("phrases.json");

export function siteList(id: string, sites: WarmupSiteList["sites"], extra: Partial<WarmupSiteList> = {}): WarmupSiteList {
  return { id, name: id, country: "DE", builtIn: true, language: "de", searchEngine: null, searchTerms: [], sites, checkedAt: null, ...extra };
}

export function createAutoClock(start = new Date("2026-11-23T09:00:00Z")): WarmupClock & { elapsedMs(): number } {
  let nowMs = start.getTime();
  return {
    now: () => new Date(nowMs),
    elapsedMs: () => nowMs - start.getTime(),
    async sleep(ms, signal) {
      signal?.throwIfAborted();
      nowMs += Math.max(0, ms);
      await Promise.resolve();
      signal?.throwIfAborted();
    },
  };
}

class FakeToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function inside(box: Box, x: number, y: number): boolean {
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
}

function element(fixture: FixtureElement): SnapshotElement {
  return {
    ref: fixture.ref,
    role: fixture.role,
    name: fixture.name,
    box: fixture.box ?? { x: 100, y: 100, width: 120, height: 32 },
    focusable: fixture.focusable ?? true,
    editable: fixture.editable ?? false,
  };
}

export interface FakeWeb {
  run: ToolRunner;
  calls: FakeCall[];
  // Calls made with the given name.
  named(name: string): FakeCall[];
}

export function createFakeWeb(pages: FixturePages, clock: WarmupClock): FakeWeb {
  const calls: FakeCall[] = [];
  let url = "about:blank";
  let arrivedAt = clock.now().getTime();
  let navigationCount = 0;
  let pendingError: string | null = null;
  let tabs: TabInfo[] = [{ id: "t1", url, title: "", windowId: "w1", active: true, default: true }];
  let nextTab = 2;

  const page = (): FixturePage => pages[url] ?? { title: "Plain page" };
  const title = (): string => {
    const current = page();
    if (current.challengeMs !== undefined && clock.now().getTime() - arrivedAt < current.challengeMs) return "Just a moment...";
    return current.title ?? "Plain page";
  };

  function land(target: string): void {
    const fixture = pages[target];
    if (fixture?.netError !== undefined) {
      pendingError = fixture.netError;
      return;
    }
    url = fixture?.redirectTo ?? target;
    navigationCount += 1;
    arrivedAt = clock.now().getTime();
  }

  function navigate(args: Record<string, unknown>): unknown {
    const target = String(args.url);
    land(target);
    if (pendingError !== null) {
      const name = pendingError;
      pendingError = null;
      throw new FakeToolError("navigation_failed", `navigation to ${target} failed: ${name}`);
    }
    return { url, status: 200 };
  }

  function evaluate(args: Record<string, unknown>): unknown {
    const current = page();
    if (args.script === LINK_READ_SCRIPT) {
      const links = (current.links ?? []).map((link) => ({ href: link.href, text: link.text, target: link.target ?? "", box: link.box }));
      return { kind: "script", world: "isolated", ok: true, json: { url, viewport: VIEWPORT, links } };
    }
    if (args.script === PAGE_READ_SCRIPT) {
      const json = { url, title: title(), viewport: VIEWPORT, passwordInput: current.passwordInput ?? false, textBlocks: current.textBlocks ?? [{ x: 80, y: 200, width: 600, height: 80 }] };
      return { kind: "script", world: "isolated", ok: true, json };
    }
    throw new Error(`the fake runs only the robot scripts, got ${String(args.script).slice(0, 40)}`);
  }

  function frames(): FrameInfo[] {
    const main: FrameInfo = { frameId: "main", url, name: "", origin: new URL(url === "about:blank" ? "http://blank.invalid" : url).origin, isOOPIF: false, visible: true, loadState: "load" };
    const children = (page().frames ?? []).map((frame) => ({
      frameId: frame.frameId,
      parentFrameId: "main",
      url: frame.url,
      name: "",
      origin: new URL(frame.url).origin,
      isOOPIF: true,
      box: { x: 0, y: 500, width: 1280, height: 220 },
      visible: frame.visible ?? true,
      loadState: "load" as const,
    }));
    return [main, ...children];
  }

  function act(call: FakeCall): unknown {
    const { name, args } = call;
    const current = page();
    switch (name) {
      case "navigate":
        return navigate(args);
      case "snapshot":
        return { url, title: title(), tree: { ref: "root", role: "document", name: title(), children: [] }, elements: (current.elements ?? []).map(element) };
      case "evaluate":
        return evaluate(args);
      case "load_state":
        return { navigationCount, url, phase: "load", idle: true };
      case "wait_for_load_state": {
        if (pendingError !== null) {
          const failed = pendingError;
          pendingError = null;
          throw new FakeToolError("navigation_failed", `navigation failed: ${failed}`);
        }
        if (navigationCount < Number(args.minNavigationCount ?? 0)) throw new FakeToolError("timeout", "wait_for_load_state: timed out");
        return { navigationCount, url, phase: "load", idle: true };
      }
      case "click_at": {
        const link = (current.links ?? []).find((candidate) => inside(candidate.box, Number(args.x), Number(args.y)));
        if (link === undefined) return { ok: true };
        call.hit = { kind: "link", label: link.href, forbidden: link.forbidden === true };
        if (link.opensTab === true || (link.target !== undefined && link.target !== "" && link.target !== "_self")) {
          tabs = tabs.map((tab) => ({ ...tab, active: false, default: false }));
          tabs.push({ id: `t${nextTab++}`, url: link.href, title: "", windowId: "w2", active: true, default: true });
        } else {
          land(link.href);
        }
        return { ok: true };
      }
      case "click": {
        const target = (current.elements ?? []).find((candidate) => candidate.ref === args.ref);
        if (target === undefined) throw new FakeToolError("no_such_ref", `no element ${String(args.ref)}`);
        call.hit = { kind: "element", label: target.name, forbidden: target.forbidden === true };
        if (target.navigatesTo !== undefined) land(target.navigatesTo);
        return { ok: true };
      }
      case "press_key":
        if (args.key === "Enter" && current.searchResults !== undefined) land(current.searchResults);
        return { ok: true };
      case "locator_click": {
        const nameMatch = /name="([^"]*)"/.exec(String(args.selector));
        const wanted = (nameMatch?.[1] ?? "").toLowerCase();
        const frame = (current.frames ?? []).find((candidate) => candidate.frameId === args.frameId);
        const button = frame?.buttons?.find((candidate) => candidate.toLowerCase().includes(wanted));
        if (button === undefined) throw new FakeToolError("timeout", "locator_click: timed out");
        call.hit = { kind: "frame_button", label: button, forbidden: false };
        return { ok: true, count: 1 };
      }
      case "list_frames":
        return { frames: frames() };
      case "list_tabs":
        return { tabs: tabs.map((tab) => (tab.id === "t1" ? { ...tab, url } : tab)) };
      case "close_tab":
        tabs = tabs.filter((tab) => tab.id !== args.tab);
        tabs = tabs.map((tab) => (tab.id === "t1" ? { ...tab, active: true, default: true } : tab));
        return { ok: true };
      case "screenshot":
        return { pngBase64: TINY_PNG_BASE64 };
      case "get_cookies":
        return { cookies: [{ name: "a", value: "1" }] };
      case "type":
      case "scroll":
      case "mouse_move":
      case "set_dialog_policy":
        return { ok: true };
      default:
        throw new FakeToolError("unknown_tool", `the fake serves no tool ${name}`);
    }
  }

  return {
    calls,
    named: (name) => calls.filter((call) => call.name === name),
    run: async (name, args) => {
      const call: FakeCall = { name, args: structuredClone(args), url };
      calls.push(call);
      return act(call);
    },
  };
}

export const SEARCH_TERMS = ["wetter morgen", "nachrichten heute", "fussball ergebnisse", "rezepte schnell", "bahn fahrplan", "kino programm", "lampe kaufen", "stuhl test", "berlin ausflug", "boerse aktuell"];

// The fixture list of sites.json and search.json.
export const fixtureList: WarmupSiteList = siteList(
  "builtin:DE",
  [
    { url: "https://www.news.example/", theme: "news" },
    { url: "https://www.shop.example/", theme: "shopping" },
    { url: "https://www.forum.example/", theme: "tech" },
    { url: "https://www.video.example/", theme: "video", video: true, videoPath: "/watch/" },
    { url: "https://www.files.example/", theme: "tech" },
  ],
  { searchEngine: "https://www.search.example/", searchTerms: SEARCH_TERMS },
);

export const fixtureGlobalList: WarmupSiteList = siteList("builtin:global", [{ url: "https://www.wiki.example/", theme: "reference" }], { country: "global", language: "en" });

export const TWENTY_MINUTES_MS = 1_200_000;

export interface LoopHarness {
  input: BrowsingInput;
  web: FakeWeb;
  clock: WarmupClock & { elapsedMs(): number };
  events: RobotEvent[];
  controller: AbortController;
}

export function loopHarness(pages: FixturePages, seed: string, overrides: Partial<BrowsingInput> = {}): LoopHarness {
  const clock = createAutoClock();
  const web = createFakeWeb(pages, clock);
  const events: RobotEvent[] = [];
  const controller = new AbortController();
  const input: BrowsingInput = {
    tools: createRobotTools(web.run),
    random: createSeededRandom(seed),
    clock,
    budgetMs: TWENTY_MINUTES_MS,
    lists: [fixtureList],
    globalList: fixtureGlobalList,
    returnUrls: [],
    options: { search: true, video: true, cookieBanners: "mixed" },
    language: "de-DE",
    touch: false,
    phrases: fakePhrases,
    record: (event) => events.push(event),
    exitMoved: async () => false,
    signal: controller.signal,
    ...overrides,
  };
  return { input, web, clock, events, controller };
}
