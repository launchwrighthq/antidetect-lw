// The device config a launch starts from, and the headers the exit gate probes send
// as that device (spec 2026-11-20-proxy-exit-gate 2.4).

import { applyAdvancedOverrides, type DeviceConfig, type ProfileOptions } from "@antidetect/contracts";
import type { BrowserProfile, ProfileStore } from "@antidetect/profiles";
import type { DeviceDb } from "./deviceDb.ts";
import { applyEngineRelease } from "./engineRelease.ts";
import { resolveLaunchEngine } from "./engineResolve.ts";
import type { EngineStore, InstalledEngine } from "./engineStore.ts";
import { notFound } from "./errors.ts";
import { listPresets, presetConfig } from "./hardwarePresets.ts";
import { applyLocaleAndRegion } from "./localeConfig.ts";
import { withHostSignals } from "./storageVolume.ts";

export interface ProbeIdentity {
  userAgent: string;
  acceptLanguage: string;
}

export interface ProbeIdentityDeps {
  profiles: Pick<ProfileStore, "get">;
  deviceDb: Pick<DeviceDb, "getConfig">;
  optionsFor: (profileId: string) => ProfileOptions;
  engines: EngineStore;
}

// A hardware preset fills the whole device config (spec option 2, D23); with no
// preset the bound device applies. The release fields of the launch engine come
// next (engine-version-updates D14), then the Advanced section overrides single surfaces (R26).
// The disk and Bluetooth claim comes last, from the canvas seed of the profile and never from
// the host (host-signal-consistency D2, D7).
// A preset id that resolves nowhere fails: a fall back to the bound device would
// change the fingerprint (profile-backup-transfer spec 2.7).
export function boundDeviceConfig(
  profile: BrowserProfile,
  options: ProfileOptions,
  deviceDb: Pick<DeviceDb, "getConfig">,
  engine: InstalledEngine,
): DeviceConfig {
  const presetId = options.hardwarePresetId;
  const config = presetId ? presetConfig(presetId, deviceDb) : deviceDb.getConfig(profile.deviceProfileId);
  if (!config && presetId) {
    throw notFound(
      `profile ${profile.id} uses hardware preset ${presetId}, which is neither in the device catalog nor a transferred device; pick another preset`,
    );
  }
  if (!config) throw notFound(`profile ${profile.id} binds device ${profile.deviceProfileId}, which is not in the device database`);
  const released = applyEngineRelease({ ...config, noiseSeeds: profile.seeds }, engine);
  const overridden = applyAdvancedOverrides(released, options.advancedOverrides);
  return withRectNoiseOff(withHostSignals(overridden, profile.seeds.canvas));
}

// An empty rects seed keeps the engine's rectangle noise off (fingerprint-consistency D1).
export function withRectNoiseOff(config: DeviceConfig): DeviceConfig {
  return { ...config, noiseSeeds: { ...config.noiseSeeds, rects: "" } };
}

// --remote-debugging-pipe turns on AutomationControlled, and the engine reads
// this key first, so every launch sets it, switch off or on (automation-port D5).
export function withWebdriverOff(config: DeviceConfig): DeviceConfig {
  return { ...config, navigator: { ...config.navigator, webdriver: false } };
}

// The q-values Chromium adds to --accept-lang: 1 for the first language, then 0.1 less each.
export function acceptLanguageOf(languages: readonly string[]): string {
  return languages
    .map((language, index) => (index === 0 ? language : `${language};q=${Math.max(1, 10 - index) / 10}`))
    .join(",");
}

function identityOf(config: DeviceConfig): ProbeIdentity {
  return { userAgent: config.navigator.userAgent, acceptLanguage: acceptLanguageOf(config.navigator.languages) };
}

export function probeIdentityReader(deps: ProbeIdentityDeps): (profileId: string) => Promise<ProbeIdentity> {
  return async (profileId) => {
    const profile = await deps.profiles.get(profileId);
    if (!profile) throw notFound(`no profile ${profileId}`);
    const options = deps.optionsFor(profileId);
    // The proxy check sends the user agent of the engine the launch resolves.
    const engine = resolveLaunchEngine(deps.engines, options.engineMajor ?? null);
    // The languages come from the locale alone, so no exit is needed here.
    return identityOf(applyLocaleAndRegion(boundDeviceConfig(profile, options, deps.deviceDb, engine), { options, exit: null }));
  };
}

// The script test has no profile, so its probes send the headers of the first preset.
export function presetProbeIdentity(): ProbeIdentity {
  const preset = listPresets()[0];
  if (!preset) throw new Error("the device catalog lists no hardware preset, so the gate probes have no User-Agent to send");
  return identityOf(preset.deviceConfig);
}
