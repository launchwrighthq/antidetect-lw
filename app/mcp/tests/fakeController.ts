// An in-process EngineController backed by the reference fake engine, and a
// ControllerResolver over named controllers. A test drives the MCP server
// through them and reads engine.inputEvents to confirm each tool produced the
// expected page effect and the humanInput flag.

import { FakeEngine, makeHandlers } from "@antidetect/fake-engine";
import type { CdpEndpoint, EngineMethod, EngineParams, EngineResult } from "@antidetect/contracts";
import {
  ProfileFilterError,
  ProfileSelectionError,
  type ControllerResolver,
  type EngineController,
  type ProfileInfo,
  type ProfileListFilter,
} from "../src/engineController.ts";

export interface InProcessController extends EngineController {
  engine: FakeEngine;
}

export function fakeController(): InProcessController {
  const engine = new FakeEngine();
  const handlers = makeHandlers(engine);
  return {
    engine,
    call<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
      // The engine host turns the wheel before a human scroll call, and the
      // engine only records the call.
      if (method === "scroll") {
        const scroll = params as EngineParams<"scroll">;
        if (scroll.humanInput) {
          const steps = [{ deltaX: scroll.deltaX, deltaY: scroll.deltaY, offsetMs: 0 }];
          engine.dispatchGesture({ gesture: { type: "scroll", touch: false, scroll: { steps } }, tab: scroll.tab });
        }
      }
      const handler = handlers[method] as (p: EngineParams<M>) => EngineResult<M> | Promise<EngineResult<M>>;
      return Promise.resolve(handler(params));
    },
    // One sample at the point: this double checks the tool wiring. The engine
    // host plans the human path and checks the viewport. A pinch or a rotate
    // sends two fingers that start and end on the point.
    async pointAt(action) {
      if (action.kind === "pinch" || action.kind === "rotate") {
        const finger = [{ x: action.x, y: action.y, offsetMs: 0 }, { x: action.x, y: action.y, offsetMs: action.durationMs }];
        return engine.dispatchGesture({ gesture: { type: "touch", touch: { fingers: [finger, finger] } }, tab: action.tab });
      }
      if (action.kind === "down" || action.kind === "up") {
        const path = [{ x: action.x ?? 0, y: action.y ?? 0, offsetMs: 0 }];
        return engine.dispatchGesture({ gesture: { type: "pointer", touch: false, pointer: { kind: action.kind, button: action.button, path } }, tab: action.tab });
      }
      const button = action.kind === "move" ? "left" : action.button;
      const path = [{ x: action.x, y: action.y, offsetMs: 0 }];
      if (action.kind === "drag") {
        for (const point of [...(action.via ?? []), { x: action.toX, y: action.toY }]) path.push({ ...point, offsetMs: path.length * 100 });
      }
      if (action.kind === "hold") path.push({ x: action.x, y: action.y, offsetMs: action.durationMs });
      // The engine replays a hold as a drag held on the point.
      const kind = action.kind === "hold" ? "drag" : action.kind;
      const modifiers = action.kind === "click" || action.kind === "doubleClick" || action.kind === "drag" ? action.modifiers : undefined;
      const pointer = { kind, button, path, ...(modifiers === undefined ? {} : { modifiers }) };
      return engine.dispatchGesture({ gesture: { type: "pointer", touch: false, pointer }, tab: action.tab });
    },
    async keyboard(action) {
      if (action.kind === "insertText") return engine.dispatchGesture({ gesture: { type: "keys", keys: { strokes: [{ key: "", text: action.text, dwellMs: 0, flightMs: 0 }] } }, tab: action.tab });
      if (action.kind === "down" || action.kind === "up") {
        return engine.dispatchGesture({ gesture: { type: "keys", keys: { strokes: [{ key: action.key, type: action.kind, dwellMs: 0, flightMs: 0 }] } }, tab: action.tab });
      }
      const keys = action.kind === "press" ? [action.key] : [...action.text];
      const modifiers = action.kind === "press" && action.modifiers !== undefined ? { modifiers: action.modifiers } : {};
      const strokes = keys.map((key) => ({ key, dwellMs: 60, flightMs: 80, ...modifiers }));
      return engine.dispatchGesture({ gesture: { type: "keys", keys: { strokes } }, tab: action.tab });
    },
  };
}

export interface TestProfile {
  id: string;
  name: string;
  controller: EngineController;
  focused?: boolean;
  status?: string;
  tags?: string[];
  cdp?: CdpEndpoint | null;
}

function matches(entry: TestProfile, filter: ProfileListFilter, known: Set<string>): boolean {
  for (const name of [...(filter.tag ?? []), ...(filter.status === undefined ? [] : [filter.status])]) {
    if (!known.has(name)) throw new ProfileFilterError(`no tag or status named "${name}"`);
  }
  if (filter.search !== undefined && !entry.name.toLowerCase().includes(filter.search.toLowerCase())) return false;
  if (filter.tag !== undefined && !filter.tag.some((tag) => entry.tags?.includes(tag))) return false;
  return filter.status === undefined || entry.status === filter.status;
}

function info(entry: TestProfile, focusedId: string | undefined): ProfileInfo {
  const labels = entry.status === undefined ? {} : { status: entry.status, tags: entry.tags ?? [] };
  return { id: entry.id, name: entry.name, focused: entry.id === focusedId, launched: true, engine: "fake", cdp: entry.cdp ?? null, ...labels };
}

// The resolution rules of agent-control spec 2.10, as the core applies them. The
// list filter knows the tag and status names the profiles hold, and matches a
// search against the name only.
export function resolverFor(profiles: TestProfile[]): ControllerResolver {
  return {
    resolve(profile) {
      if (profile === undefined) {
        const focused = profiles.find((entry) => entry.focused) ?? profiles[0];
        if (!focused) throw new Error("no launched profile to drive; launch a profile first");
        return { id: focused.id, controller: focused.controller };
      }
      const byId = profiles.find((entry) => entry.id === profile);
      if (byId) return { id: byId.id, controller: byId.controller };
      const byName = profiles.filter((entry) => entry.name === profile);
      if (byName.length > 1) throw new ProfileSelectionError("invalid_profile", `two profiles are named ${profile}`);
      const [match] = byName;
      if (!match) throw new ProfileSelectionError("no_such_profile", `no launched profile ${profile}`);
      return { id: match.id, controller: match.controller };
    },
    list(filter: ProfileListFilter = {}): ProfileInfo[] {
      const focusedId = profiles.find((entry) => entry.focused)?.id ?? profiles[0]?.id;
      const known = new Set(profiles.flatMap((entry) => [...(entry.tags ?? []), ...(entry.status ? [entry.status] : [])]));
      return profiles.filter((entry) => matches(entry, filter, known)).map((entry) => info(entry, focusedId));
    },
  };
}

export function singleResolver(controller: EngineController): ControllerResolver {
  return resolverFor([{ id: "p1", name: "Profile 1", controller, focused: true }]);
}
