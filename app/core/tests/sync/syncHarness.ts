// In-process fake engines for the sync tests. Each engine drives the real
// AutomationClient and automationController with its own seeded random
// source, so each follower plans its own human path and timing.

import type { EngineMethod, EngineParams, EngineResult, InputEvent, TabId, TargetDescriptor } from "@antidetect/contracts";
import { AutomationClient, EngineInputInjector, type EngineClient } from "@antidetect/engine-host";
import { FakeEngine, makeHandlers, sampleDesktopConfig } from "@antidetect/fake-engine";
import type { EngineController } from "@antidetect/mcp";
import { automationController } from "../../src/automationController.ts";

export const PAGE_URL = "https://site.test/";

// A small deterministic PRNG (mulberry32).
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface FakeProfile {
  engine: FakeEngine;
  controller: EngineController;
  firstTab: TabId;
}

function inProcessClient(engine: FakeEngine): EngineClient {
  const handlers = makeHandlers(engine);
  return {
    async call<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
      const handler = handlers[method] as (p: EngineParams<M>) => EngineResult<M> | Promise<EngineResult<M>>;
      return handler(params);
    },
    async close() {},
  };
}

export async function startFakeProfile(seed: number, url = PAGE_URL): Promise<FakeProfile> {
  const engine = new FakeEngine({ random: mulberry32(seed + 1000) });
  engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: `/tmp/sync-${seed}` });
  const client = inProcessClient(engine);
  const automation = new AutomationClient(client, new EngineInputInjector(client, { touch: false }), {
    random: mulberry32(seed),
    pointerStart: { x: 40 + seed * 7, y: 400 + seed * 3 },
  });
  const controller = automationController(automation);
  const { tabs } = await controller.call("listTabs", {});
  const firstTab = tabs[0]!.id;
  await controller.call("navigate", { url, tab: firstTab });
  return { engine, controller, firstTab };
}

// The descriptor the leader probe gives for an element of the fake base page.
export function descriptor(fields: Partial<TargetDescriptor> = {}): TargetDescriptor {
  return {
    frameId: "f1",
    frameUrl: PAGE_URL,
    frameName: "",
    role: "textbox",
    name: "Search",
    tag: "input",
    id: null,
    testId: null,
    text: null,
    cssPath: "body > input:nth-of-type(1)",
    nth: 0,
    box: { x: 16, y: 64, width: 320, height: 40 },
    editable: true,
    ...fields,
  };
}

export const SUBMIT = descriptor({
  role: "button", name: "Submit", tag: "button", text: "Submit", cssPath: "body > button", box: { x: 16, y: 120, width: 120, height: 40 }, editable: false,
});

type Event = InputEvent;

// Builders for leader events. seq is not read by the action builder.
export const ev = {
  down: (at: number, x: number, y: number, target: TargetDescriptor | null = null, tab = "L1"): Event => ({
    kind: "pointer", type: "down", seq: 0, at, tab, x, y, button: "left", buttons: 1, clickCount: 1, modifiers: [],
    pointerType: "mouse", frameId: "f1", target,
  }),
  move: (at: number, x: number, y: number, tab = "L1"): Event => ({
    kind: "pointer", type: "move", seq: 0, at, tab, x, y, button: "left", buttons: 1, clickCount: 0, modifiers: [],
    pointerType: "mouse", frameId: "f1",
  }),
  up: (at: number, x: number, y: number, tab = "L1"): Event => ({
    kind: "pointer", type: "up", seq: 0, at, tab, x, y, button: "left", buttons: 0, clickCount: 1, modifiers: [],
    pointerType: "mouse", frameId: "f1",
  }),
  key: (at: number, key: string, text: string, modifiers: Array<"Control" | "Alt" | "Meta" | "Shift"> = [], tab = "L1"): Event => ({
    kind: "key", type: "down", seq: 0, at, tab, key, code: key, modifiers, text,
  }),
  keyUp: (at: number, key: string, tab = "L1"): Event => ({
    kind: "key", type: "up", seq: 0, at, tab, key, code: key, modifiers: [], text: "",
  }),
};

export async function until(check: () => boolean, what: string, timeoutMs = 8000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
