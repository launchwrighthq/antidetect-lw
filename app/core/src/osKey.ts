// The OS key of a device config (hardware-leaks spec 2.8): the name of the
// catalog OS profile and, through fontStoreKeyFor, of the operator font store
// folder. The rules are the catalog's data/os-keys.json, so the core and the
// catalog agree on every key.

import type { DeviceConfig } from "@antidetect/contracts";
import {
  loadProfiles,
  osKeyFor as catalogOsKeyFor,
  PLATFORMS,
  type DeviceFile,
  type OsKeyRule,
  type Platform,
} from "@antidetect/device-catalog";

// Read once at module load, like the catalog devices in hardwarePresets.ts.
const OS_KEY_RULES: readonly OsKeyRule[] = loadProfiles().osKeys;

function isPlatform(value: string): value is Platform {
  return (PLATFORMS as readonly string[]).includes(value);
}

// null means the catalog has no OS profile for this platform and version. A
// device database row has no device file, so the config stands in for one: the
// catalog rules read only the platform and userAgentData.platformVersion.
export function osKeyFor(config: DeviceConfig, rules: readonly OsKeyRule[] = OS_KEY_RULES): string | null {
  const { platform, mobile } = config.navigator.userAgentData;
  if (!isPlatform(platform)) return null;
  const device: DeviceFile = { id: "", label: "", class: mobile ? "mobile" : "desktop", platform, source: "", device: config };
  return catalogOsKeyFor(device, rules);
}

// A vendor OS key such as android-14-samsung differs from android-14 only in
// voices and the emoji face. Both draw from the same AOSP font files, so the
// font store keeps one folder per Android version.
const VENDOR_ANDROID_KEY = /^(android-\d+)-[a-z]+$/;

export function fontStoreKeyFor(config: DeviceConfig, rules: readonly OsKeyRule[] = OS_KEY_RULES): string | null {
  const osKey = osKeyFor(config, rules);
  return osKey?.replace(VENDOR_ANDROID_KEY, "$1") ?? null;
}
