// The machine checks of the app status bar (hardware-leaks spec 2.9, D9, A4).
// They read the stored host capability record of the engine binary, the
// operator font store and the device list. A failed check informs only: every
// profile still launches. The record is keyed by binary, so a rebuilt engine
// is probed again before the next report.

import { gpuKey, loadProfiles, type CatalogProfiles } from "@antidetect/device-catalog";
import type { MachineCheck, MachineCheckReport, MachineShortfall } from "@antidetect/contracts";
import type { DeviceDb, DeviceRow } from "./deviceDb.ts";
import { behindStableSince, isBehindStable } from "./engineStaleness.ts";
import type { InstalledEngine } from "./engineStore.ts";
import type { HostCompatibility, HostState } from "./hostCompatibility.ts";
import { fontsCheck } from "./machineCheckFonts.ts";
import { gpuChecks, unprobedGpuChecks } from "./machineCheckGpu.ts";
import { osKeyFor } from "./osKey.ts";

export interface MachineChecks {
  report(): Promise<MachineCheckReport>;
}

export interface MachineCheckDeps {
  // null when the core runs the fake engine.
  hostCompatibility: HostCompatibility | null;
  fontStoreDir: string;
  deviceDb: DeviceDb;
  profiles?: CatalogProfiles;
  // The host OS, which picks the GPU backend of each launch. Absent, process.platform.
  platform?: NodeJS.Platform;
  // The engine a Latest profile launches on (engine-version-updates spec D16).
  // Absent, the engine check reads no staleness.
  latestEngine?: () => InstalledEngine | null;
  now?: () => Date;
}

// Fail the engine check when the Latest engine is behind stable (spec D16).
function withStaleness(check: MachineCheck, latest: InstalledEngine | null, today: Date, completeDevices: number): MachineCheck {
  if (!latest?.nextStableDate || !isBehindStable(latest.nextStableDate, today)) return check;
  return {
    ...check,
    pass: false,
    explanation: `${check.explanation} The Latest engine (Chrome ${latest.version}) is behind stable.`,
    shortfalls: [
      ...check.shortfalls,
      {
        what: `Chrome ${latest.major} is behind stable since ${behindStableSince(latest.nextStableDate)}: Chrome ${latest.major + 1} was stable on ${latest.nextStableDate}`,
        devices: completeDevices,
        instead: "Profiles on Latest still launch and claim an old Chrome major. Install a newer engine with tools/engine-install.sh latest.",
      },
    ],
  };
}

function engineCheck(state: HostState | null, completeDevices: number): MachineCheck {
  const base = { id: "engine" as const, title: "Engine" };
  if (!state) {
    return {
      ...base,
      pass: false,
      explanation: "No engine binary is set (ANTIDETECT_ENGINE_PATH), so the core runs the fake test engine. Profiles open no real browser.",
      shortfalls: [],
    };
  }
  if (!state.capabilities) {
    return {
      ...base,
      pass: false,
      explanation: "The engine did not answer the hardware probe. Every profile still launches.",
      shortfalls: [{ what: state.problem ?? "the probe gave no record", devices: completeDevices, instead: "The GPU checks cannot run until the probe succeeds." }],
    };
  }
  return {
    ...base,
    pass: true,
    explanation: `The engine (${state.capabilities.browserVersion}) started headless and answered the hardware probe.`,
    shortfalls: [],
  };
}

// The reason a row is not complete: a missing OS profile, GPU profile or both.
function missingProfiles(row: DeviceRow, profiles: CatalogProfiles): string[] {
  const reasons: string[] = [];
  const { platform, platformVersion } = row.config.navigator.userAgentData;
  const osKey = osKeyFor(row.config, profiles.osKeys);
  if (!osKey || !profiles.os.has(osKey)) reasons.push(`No OS profile for ${platform} ${platformVersion}`);
  const renderer = row.config.webgl?.unmaskedRenderer;
  if (!renderer) reasons.push("No WebGL data in the device file");
  else if (!profiles.gpu.has(gpuKey(renderer))) reasons.push(`No GPU profile for ${renderer}`);
  return reasons;
}

function deviceDataCheck(rows: readonly DeviceRow[], profiles: CatalogProfiles): MachineCheck {
  const counts = new Map<string, number>();
  for (const row of rows.filter((entry) => !entry.complete)) {
    for (const reason of missingProfiles(row, profiles)) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  const shortfalls: MachineShortfall[] = [...counts.entries()]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([what, devices]) => ({
      what,
      devices,
      instead: "These devices stay out of the random pool. A profile that picks one gets WebGL2, WebGPU, voices and emoji that do not match the real device.",
    }));
  const pass = shortfalls.length === 0;
  return {
    id: "device-data",
    title: "Device data",
    pass,
    explanation: pass
      ? "Every device in the list has an OS profile and a GPU profile."
      : "Some devices have no measured OS or GPU profile. The count is of those devices.",
    shortfalls,
  };
}

export function createMachineChecks(deps: MachineCheckDeps): MachineChecks {
  const profiles = deps.profiles ?? loadProfiles();
  return {
    async report(): Promise<MachineCheckReport> {
      const state = deps.hostCompatibility ? await deps.hostCompatibility.state() : null;
      const rows = deps.deviceDb.listRows();
      const configs = rows.filter((row) => row.complete).map((row) => row.config);
      const capabilities = state?.capabilities ?? null;
      return {
        browserVersion: capabilities?.browserVersion ?? null,
        completeDevices: configs.length,
        checks: [
          withStaleness(engineCheck(state, configs.length), deps.latestEngine?.() ?? null, deps.now?.() ?? new Date(), configs.length),
          ...(capabilities ? gpuChecks(configs, capabilities, deps.platform ?? process.platform) : unprobedGpuChecks(configs.length)),
          await fontsCheck(deps.fontStoreDir, configs),
          deviceDataCheck(rows, profiles),
        ],
      };
    },
  };
}
