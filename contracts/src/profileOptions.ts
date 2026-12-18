// The per-profile option groups the editor sets (spec section 2.5, options 1 to
// 4): Google services, the hardware preset, the proxy exit country, the TOR flag
// and the automation state. Every layer reads these exact names. The defaults
// match spec 3.1: Google off, TOR off, automation off. TileStatus is the live
// tile state the home reads per profile (spec section 2.4).

import type { DeviceConfig } from "./deviceConfig.ts";
import { DEFAULT_LOCALE_ID } from "./locales.ts";
import type { SolverMode } from "./solvers.ts";

export type TileStatus = "idle" | "launching" | "running" | "paused";

export interface AutomationConnectors {
  playwright: boolean;
  google: boolean;
  customHttp: boolean;
}

// Playwright and Puppeteer access (automation-port D1). enabled opens a CDP
// endpoint at the next launch; humanInput routes script input as planned gestures.
export interface CdpConfig {
  enabled: boolean;
  humanInput: boolean;
}

export interface AutomationConfig {
  allowAgents: boolean;
  connectors: AutomationConnectors;
  cdp: CdpConfig;
  // Let agents drive extensions (extension-automation D1). A restore and an
  // import write false (D18).
  extensions: boolean;
}

// The editor's Advanced section (spec section 2.5, option 2, D23, R26). Each set
// field overrides one device surface on top of the preset or bound device config.
// An unset field keeps the preset value. cpuArchitecture maps to the
// userAgentData architecture (x86-64 or ARM64).
export interface AdvancedOverrides {
  webglUnmaskedVendor?: string;
  webglUnmaskedRenderer?: string;
  cpuArchitecture?: string;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  maxTouchPoints?: number;
  sensorsAvailable?: boolean;
}

export interface ProfileOptions {
  googleServices: boolean;
  // Hide the installed extensions from websites (spec D30). Default on.
  hideExtensions: boolean;
  hardwarePresetId: string | null;
  exitCountry: string | null;
  tor: boolean;
  automation: AutomationConfig;
  advancedOverrides: AdvancedOverrides | null;
  // The profile locale id from LOCALES (spec D41). null keeps the device
  // config's own locale, for a profile created before the setting existed.
  locale: string | null;
  // Where the time zone and the location come from when the profile sets no
  // manual override: the locale's capital, or the proxy exit (spec D41).
  regionSource: "locale" | "proxy";
  // The Chrome major the profile pins, or null to follow the newest installed
  // engine (engine-version-updates spec D12).
  engineMajor: number | null;
  // Up to 10 http or https URLs that open in new tabs at each launch
  // (organisation spec D9). The core checks them on save.
  startPages: string[];
  // Captcha solving: follow the app switch, or force it on or off (captcha-solvers D8).
  solverMode: SolverMode;
  // Offer to save, and fill, passwords, addresses and cards (agent-windows-without-frames D5).
  formFill: boolean;
}

// A fresh options set with the safe defaults. A profile created before the
// options table existed reads these same defaults (profileOptionsStore).
export function defaultProfileOptions(): ProfileOptions {
  return {
    googleServices: false,
    hideExtensions: true,
    hardwarePresetId: null,
    exitCountry: null,
    tor: false,
    automation: {
      allowAgents: false,
      connectors: { playwright: true, google: false, customHttp: false },
      cdp: { enabled: false, humanInput: true },
      extensions: false,
    },
    advancedOverrides: null,
    locale: DEFAULT_LOCALE_ID,
    regionSource: "locale",
    engineMajor: null,
    startPages: [],
    solverMode: "inherit",
    formFill: true,
  };
}

// Apply the Advanced overrides on top of a device config before launch (R26).
// Each set field replaces one surface; an unset field keeps the preset or bound
// value. The result keeps the full shape the engine reads.
export function applyAdvancedOverrides(
  config: DeviceConfig,
  overrides: AdvancedOverrides | null,
): DeviceConfig {
  if (!overrides) return config;
  const navigator = {
    ...config.navigator,
    userAgentData: { ...config.navigator.userAgentData },
  };
  if (overrides.cpuArchitecture !== undefined) {
    navigator.userAgentData.architecture = overrides.cpuArchitecture;
  }
  if (overrides.hardwareConcurrency !== undefined) {
    navigator.hardwareConcurrency = overrides.hardwareConcurrency;
  }
  if (overrides.deviceMemory !== undefined) navigator.deviceMemory = overrides.deviceMemory;
  if (overrides.maxTouchPoints !== undefined) navigator.maxTouchPoints = overrides.maxTouchPoints;
  const webgl = { ...config.webgl };
  if (overrides.webglUnmaskedVendor !== undefined) webgl.unmaskedVendor = overrides.webglUnmaskedVendor;
  if (overrides.webglUnmaskedRenderer !== undefined) {
    webgl.unmaskedRenderer = overrides.webglUnmaskedRenderer;
  }
  const sensors = { ...config.sensors };
  if (overrides.sensorsAvailable !== undefined) sensors.available = overrides.sensorsAvailable;
  return { ...config, navigator, webgl, sensors };
}
