// The desktop presence of the fake engine (agent-display spec 2.3). The fake has
// no window, so it records the state, and a core test reads the record. A new
// session keeps the state, because it belongs to the process.

import { UNKNOWN_METHOD_CODE, type DesktopPresence } from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import { FAKE_ENGINE_SWITCH_PREFIX } from "./loadedExtensions.ts";

// The fake acts as an engine build before setDesktopPresence: the method
// answers unknown_method and the off switch has no effect.
export const NO_DESKTOP_PRESENCE_SWITCH = `${FAKE_ENGINE_SWITCH_PREFIX}no-desktop-presence`;

// The test-only request that reads the record. It is not in ENGINE_METHODS.
export const FAKE_DESKTOP_PRESENCE_METHOD = "fakeDesktopPresence";

export interface DesktopPresenceRecord {
  // The state at the start of the process.
  startedOn: boolean;
  onDesktop: boolean;
  // The onDesktop of each setDesktopPresence, in call order.
  calls: boolean[];
}

export class DesktopPresenceState {
  private readonly startedOn: boolean;
  private readonly calls: boolean[] = [];
  private onDesktop: boolean;

  constructor(
    startsOff: boolean,
    private readonly available: boolean,
  ) {
    this.startedOn = !(startsOff && available);
    this.onDesktop = this.startedOn;
  }

  requireAvailable(): void {
    if (!this.available) throw new EngineRpcError(UNKNOWN_METHOD_CODE, "unknown method setDesktopPresence");
  }

  set(onDesktop: unknown): DesktopPresence {
    if (typeof onDesktop !== "boolean") {
      throw new EngineRpcError("invalid_params", `onDesktop must be a boolean, got ${JSON.stringify(onDesktop)}`);
    }
    this.calls.push(onDesktop);
    this.onDesktop = onDesktop;
    return { onDesktop };
  }

  record(): DesktopPresenceRecord {
    return { startedOn: this.startedOn, onDesktop: this.onDesktop, calls: [...this.calls] };
  }
}
