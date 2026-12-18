// The machine checks of the app status bar (hardware-leaks spec 2.9, D9, A4):
// GET /api/machine-checks. The core writes the report and the UI reads it.

export const MACHINE_CHECK_IDS = ["engine", "webgl-limits", "webgl-extensions", "webgpu", "fonts", "device-data"] as const;
export type MachineCheckId = (typeof MACHINE_CHECK_IDS)[number];

// One thing this machine lacks. devices counts the devices it touches: the
// complete devices, or for the device-data check the incomplete ones.
export interface MachineShortfall {
  what: string;
  devices: number;
  // What a profile does instead, in plain words.
  instead: string;
}

export interface MachineCheck {
  id: MachineCheckId;
  title: string;
  pass: boolean;
  explanation: string;
  shortfalls: MachineShortfall[];
}

export interface MachineCheckReport {
  // The engine product string of the capability record, null without one.
  browserVersion: string | null;
  completeDevices: number;
  checks: MachineCheck[];
}
