// Window bounds and show state of the fake engine (window-synchronizer spec 2.6,
// one-window-in-engine spec 2.4). Each window starts normal and fills one fixed
// work area, and the fake always honours a position, as X11 does. The fake has no
// person to minimize a window, so minimized is always false.

import {
  WINDOW_SHOW_STATES,
  type GetWindowBoundsResult,
  type SetWindowBoundsResult,
  type WindowBounds,
  type WindowShowState,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";

export const FAKE_WORK_AREA: WindowBounds = { x: 0, y: 0, width: 1920, height: 1040 };
// The whole screen, which a fullscreen window covers. The work area leaves out a 40 px panel.
export const FAKE_SCREEN: WindowBounds = { x: 0, y: 0, width: 1920, height: 1080 };

interface WindowPlacement {
  restored: WindowBounds;
  state: WindowShowState;
}

export function requireBounds(bounds: unknown, name = "bounds"): WindowBounds {
  const value = bounds as Partial<WindowBounds> | null | undefined;
  const fields = [value?.x, value?.y, value?.width, value?.height];
  if (!fields.every((field) => typeof field === "number" && Number.isFinite(field))) {
    throw new EngineRpcError("invalid_argument", `${name} needs numeric x, y, width and height`);
  }
  const [x, y, width, height] = fields as [number, number, number, number];
  if (width <= 0 || height <= 0) {
    throw new EngineRpcError("invalid_argument", `${name} width and height must be above 0, got ${width} by ${height}`);
  }
  return { x, y, width, height };
}

export function requireShowState(state: unknown): WindowShowState {
  if (!(WINDOW_SHOW_STATES as readonly unknown[]).includes(state)) {
    throw new EngineRpcError("invalid_argument", `state must be normal, maximized or fullscreen, got ${JSON.stringify(state)}`);
  }
  return state as WindowShowState;
}

function shownBounds(placement: WindowPlacement): WindowBounds {
  if (placement.state === "maximized") return FAKE_WORK_AREA;
  if (placement.state === "fullscreen") return FAKE_SCREEN;
  return placement.restored;
}

export class WindowBoundsSet {
  private readonly byWindow = new Map<string, WindowPlacement>();

  get(windowId: string): GetWindowBoundsResult {
    const placement = this.current(windowId);
    return {
      bounds: { ...shownBounds(placement) },
      workArea: { ...FAKE_WORK_AREA },
      positioned: true,
      state: placement.state,
      minimized: false,
      restoredBounds: { ...placement.restored },
    };
  }

  // The restored bounds first, then the state. No state gives the normal state.
  set(windowId: string, bounds: unknown, state: unknown): SetWindowBoundsResult {
    const placement = { restored: requireBounds(bounds), state: state === undefined ? "normal" : requireShowState(state) };
    this.byWindow.set(windowId, placement);
    return { bounds: { ...shownBounds(placement) }, positioned: true };
  }

  clear(): void {
    this.byWindow.clear();
  }

  private current(windowId: string): WindowPlacement {
    return this.byWindow.get(windowId) ?? { restored: FAKE_WORK_AREA, state: "normal" };
  }
}
