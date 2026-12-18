// Join one device, one Chrome release and the device's OS and GPU profiles into a
// full DeviceConfig (device-catalog spec 2.5, hardware-leaks spec D12), with the disk sizes
// and the Bluetooth state of data/host-signals.json (host-signal-consistency spec D3) and the
// refresh rate of data/refresh-rates.json (agent-display spec R14). The Python render in
// python/antidetect_device_catalog gives the same object.

import { validateDeviceConfig, type Brand, type DeviceConfig, type WebglConfig } from "@antidetect/contracts";
import { hostSignalFields } from "./hostSignals.ts";
import { loadLaunchDates, requireOffered } from "./launchDates.ts";
import { loadProfiles, profilesFor, type DeviceProfiles } from "./profiles.ts";
import { refreshRateOf } from "./refreshRates.ts";
import { loadReleases, releaseFor } from "./releases.ts";
import type { CatalogProfiles, ChromeRelease, DeviceClass, DeviceFile, GpuProfile, LaunchDates, OsProfile, Platform, ReleaseSet } from "./types.ts";

const TLS_OS: Record<Platform, string> = { Windows: "win", macOS: "mac", Linux: "linux", Android: "android" };

const DESKTOP_ARCH: Record<string, string> = { arm: "arm64", x86: "x64" };

// The facts of a device that pick its release fields.
export interface ReleaseDevice {
  id: string;
  platform: Platform;
  class: DeviceClass;
  // navigator.userAgentData.architecture: "x86" or "arm".
  architecture: string;
}

// The eight release fields of spec 1.3 for one device at one Chrome release.
export type ReleaseFields = Pick<DeviceConfig, "chromeVersion" | "plugins" | "mimeTypes" | "tls"> & {
  userAgent: string;
  appVersion: string;
  brands: Brand[];
  fullVersionList: Brand[];
};

function tlsTemplateFor(device: ReleaseDevice, major: number): string {
  const arch = device.platform === "Android" ? "arm64" : DESKTOP_ARCH[device.architecture];
  if (!arch) throw new Error(`device ${device.id} has an unknown architecture "${device.architecture}"`);
  return `chrome-${major}-${TLS_OS[device.platform]}-${arch}`;
}

export function tlsTemplateId(device: DeviceFile, major: number): string {
  return tlsTemplateFor(releaseDeviceOf(device), major);
}

function releaseDeviceOf(device: DeviceFile): ReleaseDevice {
  const { id, platform } = device;
  return { id, platform, class: device.class, architecture: device.device.navigator.userAgentData.architecture };
}

export function releaseFields(device: ReleaseDevice, release: ChromeRelease): ReleaseFields {
  const userAgent = release.userAgent[device.platform];
  return {
    chromeVersion: release.fullVersion,
    userAgent,
    appVersion: userAgent.replace(/^Mozilla\//, ""),
    brands: structuredClone(release.brands),
    fullVersionList: structuredClone(release.fullVersionList),
    plugins: structuredClone(release.plugins[device.class]),
    mimeTypes: structuredClone(release.mimeTypes[device.class]),
    tls: { templateId: tlsTemplateFor(device, release.major) },
  };
}

// Whose WebGL1 values win where both hold one (spec 2.8). "own": the measured values of a
// device file. "profile": the config values come from no run, as in a generated database row.
export type Webgl1Winner = "own" | "profile";

function joinWebgl(own: WebglConfig, gpu: GpuProfile | null, winner: Webgl1Winner): WebglConfig {
  if (!gpu) return own;
  const profile = structuredClone(gpu.webgl);
  if (winner === "profile") {
    const { unmaskedVendor, unmaskedRenderer } = own;
    return { unmaskedVendor, unmaskedRenderer, ...profile };
  }
  const shaderPrecision = own.shaderPrecision ?? profile.shaderPrecision;
  return {
    ...own,
    parameters: { ...profile.parameters, ...own.parameters },
    extensions: own.extensions.length > 0 ? own.extensions : profile.extensions,
    ...(shaderPrecision !== undefined ? { shaderPrecision } : {}),
  };
}

function osFields(os: OsProfile | null): Partial<DeviceConfig> {
  if (!os) return {};
  const { voices, voiceTiming, emojiFamily, genericFonts } = structuredClone(os);
  return { voices, voiceTiming, emojiFamily, genericFonts };
}

// The device families first, then each OS profile extra family the device lacks.
function joinFonts(own: string[], os: OsProfile | null): string[] {
  const extra = (os?.extraFonts ?? []).map((entry) => entry.family).filter((family) => !own.includes(family));
  return [...own, ...extra];
}

function gpuFields(gpu: GpuProfile | null): Partial<DeviceConfig> {
  if (!gpu) return {};
  const { webgl2, webgpu } = structuredClone(gpu);
  return webgpu ? { webgl2, webgpu } : { webgl2 };
}

// The OS and GPU profile fields joined into a config that holds none of them yet.
export function joinProfiles(config: DeviceConfig, found: Pick<DeviceProfiles, "os" | "gpu">, winner: Webgl1Winner = "own"): DeviceConfig {
  return {
    ...config,
    fonts: joinFonts(config.fonts, found.os),
    webgl: joinWebgl(config.webgl, found.gpu, winner),
    ...gpuFields(found.gpu),
    ...osFields(found.os),
  };
}

export function render(
  device: DeviceFile,
  major: number,
  releases: ReleaseSet = loadReleases(),
  profiles: CatalogProfiles = loadProfiles(),
  launchDates: LaunchDates = loadLaunchDates(),
): DeviceConfig {
  const release = releaseFor(releases, major);
  requireOffered(device, release, releases, launchDates);
  const part = structuredClone(device.device);
  const refreshRate = refreshRateOf(device.id, profiles.refreshRates);
  if (refreshRate !== undefined) part.screen.refreshRate = refreshRate;
  const fields = releaseFields(releaseDeviceOf(device), release);
  const released: DeviceConfig = {
    ...part,
    chromeVersion: fields.chromeVersion,
    navigator: {
      ...part.navigator,
      userAgent: fields.userAgent,
      appVersion: fields.appVersion,
      userAgentData: {
        ...part.navigator.userAgentData,
        brands: fields.brands,
        fullVersionList: fields.fullVersionList,
      },
    },
    plugins: fields.plugins,
    mimeTypes: fields.mimeTypes,
    tls: fields.tls,
  };
  const config = { ...joinProfiles(released, profilesFor(device, profiles)), ...hostSignalFields(device.id, profiles.hostSignals) };
  const result = validateDeviceConfig(config);
  if (!result.valid) {
    throw new Error(`device ${device.id} at Chrome ${major} is not a valid device config: ${result.errors.join("; ")}`);
  }
  return config;
}
