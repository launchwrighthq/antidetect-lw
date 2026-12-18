// setOneWindow of the fake engine (one-window-in-engine spec 2.2). The fake draws no bar view,
// so it records the state and each call, and a core test reads the record. The state belongs to
// the process, as the desktop presence does, so a new session keeps it.

import {
  isProfileBarDock,
  UNKNOWN_METHOD_CODE,
  type ProfileBarDock,
  type SetOneWindowParams,
  type SetOneWindowResult,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import { FAKE_ENGINE_SWITCH_PREFIX } from "./loadedExtensions.ts";

// The fake acts as an engine build before setOneWindow: the method answers unknown_method (D15).
export const NO_ONE_WINDOW_SWITCH = `${FAKE_ENGINE_SWITCH_PREFIX}no-one-window`;

// The test-only request that reads the record. It is not in ENGINE_METHODS.
export const FAKE_ONE_WINDOW_METHOD = "fakeOneWindow";

export interface OneWindowRecord {
  enabled: boolean;
  barUrl: string | null;
  dock: ProfileBarDock | null;
  appId: string | null;
  // The params of each accepted setOneWindow, in call order.
  calls: SetOneWindowParams[];
}

function requireText(value: unknown, name: string): string {
  if (typeof value !== "string" || value === "") {
    throw new EngineRpcError("invalid_params", `${name} must be a non-empty string with enabled true, got ${JSON.stringify(value)}`);
  }
  return value;
}

function requireDock(value: unknown): ProfileBarDock {
  if (!isProfileBarDock(value)) {
    throw new EngineRpcError("invalid_params", `dock must be bottom, top, left or right with enabled true, got ${JSON.stringify(value)}`);
  }
  return value;
}

export class OneWindowState {
  private enabled = false;
  private barUrl: string | null = null;
  private dock: ProfileBarDock | null = null;
  private appId: string | null = null;
  private readonly calls: SetOneWindowParams[] = [];

  constructor(private readonly available: boolean) {}

  requireAvailable(): void {
    if (!this.available) throw new EngineRpcError(UNKNOWN_METHOD_CODE, "unknown method setOneWindow");
  }

  set(params: SetOneWindowParams | undefined, onDesktop: boolean): SetOneWindowResult {
    const enabled: unknown = params?.enabled;
    if (typeof enabled !== "boolean") {
      throw new EngineRpcError("invalid_params", `enabled must be a boolean, got ${JSON.stringify(enabled)}`);
    }
    if (enabled) {
      const barUrl = requireText(params?.barUrl, "barUrl");
      const dock = requireDock(params?.dock);
      const appId = requireText(params?.appId, "appId");
      [this.barUrl, this.dock, this.appId] = [barUrl, dock, appId];
      this.calls.push({ enabled, barUrl, dock, appId });
    } else {
      [this.barUrl, this.dock, this.appId] = [null, null, null];
      this.calls.push({ enabled });
    }
    this.enabled = enabled;
    return { enabled, onDesktop };
  }

  record(): OneWindowRecord {
    return { enabled: this.enabled, barUrl: this.barUrl, dock: this.dock, appId: this.appId, calls: this.calls.map((call) => ({ ...call })) };
  }
}
