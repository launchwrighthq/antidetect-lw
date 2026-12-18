// The two file formats of the catalog (spec 2.3 and 2.4). A device file holds the
// machine facts; a release file holds the facts of one Chrome major.

import type {
  Brand,
  DeviceConfig,
  GenericFontsConfig,
  MimeTypeConfig,
  NavigatorConfig,
  PluginConfig,
  UserAgentData,
  VoiceConfig,
  VoiceTimingConfig,
  WebglProfileConfig,
  WebgpuConfig,
} from "@antidetect/contracts";

export const PLATFORMS = ["Windows", "macOS", "Linux", "Android"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const DEVICE_CLASSES = ["desktop", "mobile"] as const;
export type DeviceClass = (typeof DEVICE_CLASSES)[number];

export type DeviceUserAgentData = Omit<UserAgentData, "brands" | "fullVersionList">;

export type DeviceNavigator = Omit<NavigatorConfig, "userAgent" | "appVersion" | "userAgentData"> & {
  userAgentData: DeviceUserAgentData;
};

// A DeviceConfig without the eight release fields of spec 1.3.
export type DevicePart = Omit<DeviceConfig, "chromeVersion" | "navigator" | "plugins" | "mimeTypes" | "tls"> & {
  navigator: DeviceNavigator;
};

export interface DeviceFile {
  id: string;
  label: string;
  class: DeviceClass;
  platform: Platform;
  source: string;
  retired?: boolean;
  device: DevicePart;
}

export interface ChromeRelease {
  major: number;
  fullVersion: string;
  // The first day of the major on the Android stable channel, YYYY-MM-DD (spec 2.11).
  stableDate: string;
  brands: Brand[];
  fullVersionList: Brand[];
  userAgent: Record<Platform, string>;
  plugins: Record<DeviceClass, PluginConfig[]>;
  mimeTypes: Record<DeviceClass, MimeTypeConfig[]>;
  impersonate: Record<Platform, string | null>;
  source: string;
}

export type ReleaseSet = ReadonlyMap<number, ChromeRelease>;

// One entry of data/launch-dates.json (spec 2.12). launched is the first retail day.
export interface LaunchDate {
  launched: string;
  announced: string;
  source: string;
  url: string;
  note?: string;
}

export type LaunchDates = ReadonlyMap<string, LaunchDate>;

// A device file as loadDevices gives it. complete is true when the device has
// both an OS profile and a GPU profile, and only then is it in the random pool
// (hardware-leaks spec D12).
export type CatalogDeviceFile = DeviceFile & { complete: boolean };

// Where one profile value comes from. inferred is true when the run was not on
// the claimed OS version, GPU or Chrome major, and note says what differs.
export interface ProfileSource {
  source: string;
  host: string;
  chromeVersion: string;
  date: string;
  method: string;
  file: string;
  inferred: boolean;
  note?: string;
}

export const OS_PROFILE_FIELDS = ["voices", "firstCallVoiceCount", "voiceTiming", "emojiFamily", "genericFonts"] as const;
export type OsProfileField = (typeof OS_PROFILE_FIELDS)[number];

export const SPEAK_EVENTS = ["start", "boundary", "end"] as const;
export type SpeakEvent = (typeof SPEAK_EVENTS)[number];

// A family of the real OS that the device files lack, such as an OS version
// marker font (research/public/version-fonts.md). source names the vendor list.
export interface ExtraFont {
  family: string;
  source: string;
}

// data/os/<os-key>.json (hardware-leaks spec 2.8). speakEvents is the measured
// set of SpeechSynthesisUtterance event types; DeviceConfig has no field for it.
// Render appends each extraFonts family that the device file lacks to fonts.
export interface OsProfile {
  osKey: string;
  label: string;
  voices: VoiceConfig[];
  firstCallVoiceCount: number;
  voiceTiming: VoiceTimingConfig;
  speakEvents?: SpeakEvent[];
  emojiFamily: string;
  genericFonts: GenericFontsConfig;
  extraFonts?: ExtraFont[];
  check: { emojiShapeHash: string; fontWidths: string };
  sources: Record<OsProfileField, ProfileSource>;
}

export const GPU_OVERRIDE_FIELDS = ["webgl", "webgl2", "webgpu"] as const;

// The values of one OS key that differ from the top-level GPU profile values.
// Each field present replaces the top-level field for a device of that OS key.
export interface GpuOverride {
  webgl?: WebglProfileConfig;
  webgl2?: WebglProfileConfig;
  webgpu?: WebgpuConfig;
  check?: Record<string, unknown>;
  source: ProfileSource;
}

// data/gpu/<gpu-key>.json. The gpu key is the slug of unmaskedRenderer.
export interface GpuProfile {
  gpuKey: string;
  unmaskedVendor: string;
  unmaskedRenderer: string;
  webgl: WebglProfileConfig;
  webgl2: WebglProfileConfig;
  webgpu?: WebgpuConfig;
  check?: Record<string, unknown>;
  osOverrides?: Record<string, GpuOverride>;
  source: ProfileSource;
}

// One row of data/os-keys.json. A rule without bounds matches every version, and
// a rule with modelPrefix matches only a userAgentData.model with that prefix.
export interface OsKeyRule {
  platform: Platform;
  minMajor?: number;
  maxMajor?: number;
  modelPrefix?: string;
  osKey: string;
}

// One entry of data/host-signals.json, keyed by device id (host-signal-consistency
// spec 2.4). capacityGB lists the marketed disk sizes in decimal GB.
export interface HostSignalEntry {
  capacityGB: number[];
  bluetooth: boolean;
  source: string;
}

// How a refresh rate is known. spec: the published panel rate, from the vendor page or the
// review page of the unit. measured: what Chrome gave on the real device. fallback: 60, because
// no source fixes the rate.
export const REFRESH_RATE_BASES = ["spec", "measured", "fallback"] as const;
export type RefreshRateBasis = (typeof REFRESH_RATE_BASES)[number];

// One entry of data/refresh-rates.json, keyed by device id (agent-display spec 2.5, R14).
export interface RefreshRateEntry {
  refreshRate: number;
  basis: RefreshRateBasis;
  source: string;
  note?: string;
}

// hostSignals and refreshRates are null for a data folder without their file.
export interface CatalogProfiles {
  osKeys: readonly OsKeyRule[];
  os: ReadonlyMap<string, OsProfile>;
  gpu: ReadonlyMap<string, GpuProfile>;
  hostSignals: ReadonlyMap<string, HostSignalEntry> | null;
  refreshRates: ReadonlyMap<string, RefreshRateEntry> | null;
}
