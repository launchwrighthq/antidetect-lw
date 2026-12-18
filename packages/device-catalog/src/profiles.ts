// The OS and GPU profiles (hardware-leaks spec D12, 2.8) and the keys that join
// them to a device: the OS key from data/os-keys.json, the gpu key from the renderer.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_DATA_DIR, jsonFileNames, readJsonFile } from "./dataDir.ts";
import { loadHostSignals } from "./hostSignals.ts";
import { loadRefreshRates } from "./refreshRates.ts";
import { checkGpuProfile, checkOsKeyRules, checkOsProfile, gpuKey } from "./profileFile.ts";
import { GPU_OVERRIDE_FIELDS, type CatalogProfiles, type DeviceFile, type GpuProfile, type OsKeyRule, type OsProfile } from "./types.ts";

const OS_KEY_FILE = "os-keys.json";

function loadFolder<T>(dir: string, kind: string, check: (value: unknown, name: string) => T): Map<string, T> {
  if (!existsSync(dir)) return new Map();
  return new Map(jsonFileNames(dir).map((name) => [name.replace(/\.json$/, ""), check(readJsonFile(dir, name, kind), name)]));
}

// A data folder without os-keys.json, os/ or gpu/ has no profiles of that kind,
// so each of its devices renders without them and is not complete.
export function loadProfiles(dataDir: string = DEFAULT_DATA_DIR): CatalogProfiles {
  const hasRules = existsSync(join(dataDir, OS_KEY_FILE));
  return {
    osKeys: hasRules ? checkOsKeyRules(readJsonFile(dataDir, OS_KEY_FILE, "OS key"), OS_KEY_FILE) : [],
    os: loadFolder(join(dataDir, "os"), "OS profile", checkOsProfile),
    gpu: loadFolder(join(dataDir, "gpu"), "GPU profile", checkGpuProfile),
    hostSignals: loadHostSignals(dataDir),
    refreshRates: loadRefreshRates(dataDir),
  };
}

// What the join reads: a device file has it, and so does a rendered config with its platform
// (a device database row, hardware-leaks spec 2.8, A9).
export interface ProfileKeySource {
  platform: string;
  device: {
    navigator: { userAgentData: { platformVersion: string; model: string } };
    webgl: { unmaskedRenderer: string };
  };
}

function versionMajor(platformVersion: string): number | null {
  const head = platformVersion.split(".")[0]!;
  return /^[0-9]+$/.test(head) ? Number(head) : null;
}

function ruleMatches(rule: OsKeyRule, device: ProfileKeySource, major: number | null): boolean {
  if (rule.platform !== device.platform) return false;
  if (rule.modelPrefix !== undefined && !device.device.navigator.userAgentData.model.startsWith(rule.modelPrefix)) {
    return false;
  }
  if (rule.minMajor === undefined && rule.maxMajor === undefined) return true;
  if (major === null) return false;
  return major >= (rule.minMajor ?? -Infinity) && major <= (rule.maxMajor ?? Infinity);
}

// The OS key of a device, or null when no rule matches. The first matching rule wins.
export function osKeyFor(device: ProfileKeySource, rules: readonly OsKeyRule[]): string | null {
  const major = versionMajor(device.device.navigator.userAgentData.platformVersion);
  return rules.find((rule) => ruleMatches(rule, device, major))?.osKey ?? null;
}

export interface DeviceProfiles {
  osKey: string | null;
  gpuKey: string;
  os: OsProfile | null;
  gpu: GpuProfile | null;
}

// The GPU profile as a device of osKey sees it: the fields of its osOverrides
// entry replace the top-level fields, and osOverrides itself is left out.
export function gpuProfileFor(gpu: GpuProfile, osKey: string | null): GpuProfile {
  const { osOverrides, ...base } = gpu;
  const override = osKey === null ? undefined : osOverrides?.[osKey];
  if (!override) return base;
  const replaced = Object.fromEntries(GPU_OVERRIDE_FIELDS.filter((field) => field in override).map((field) => [field, override[field]]));
  return { ...base, ...replaced, ...(override.check ? { check: override.check } : {}), source: override.source };
}

export function profilesFor(device: ProfileKeySource, profiles: CatalogProfiles): DeviceProfiles {
  const osKey = osKeyFor(device, profiles.osKeys);
  const key = gpuKey(device.device.webgl.unmaskedRenderer);
  const gpu = profiles.gpu.get(key);
  return {
    osKey,
    gpuKey: key,
    os: osKey === null ? null : (profiles.os.get(osKey) ?? null),
    gpu: gpu ? gpuProfileFor(gpu, osKey) : null,
  };
}

export function isComplete(device: DeviceFile, profiles: CatalogProfiles): boolean {
  const found = profilesFor(device, profiles);
  return found.os !== null && found.gpu !== null;
}
