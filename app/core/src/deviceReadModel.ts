// Map a device database row into the UI device read models (app/ui/src/api/
// types.ts). The form factor and the short OS label come from the device config;
// the OS, class and Chrome version come from the row columns. A row older than
// the freshness window is flagged stale (spec section 2.3).

import type { DeviceConfig } from "@antidetect/contracts";
import type { DeviceRow } from "./deviceDb.ts";

export type FormFactor = "desktop" | "mobile";

export interface DeviceLabel {
  os: string;
  osShort: string;
  chromeVersion: string;
  formFactor: FormFactor;
}

export interface DeviceSummary {
  id: string;
  deviceClass: string;
  os: string;
  chromeVersion: string;
  formFactor: FormFactor;
  source: "collector" | "generator" | "import";
  collectedAt: string;
  stale: boolean;
  needsVersionBump: boolean;
  // false when the device has no measured GPU or OS profile data (hardware-leaks D12).
  complete: boolean;
}

export interface DeviceDetail extends DeviceSummary {
  config: DeviceConfig;
}

export function formFactorOf(config: DeviceConfig): FormFactor {
  return config.navigator.userAgentData.mobile ? "mobile" : "desktop";
}

function majorVersion(version: string): string {
  const major = version.split(".")[0];
  return major ?? version;
}

// A compact OS label for a profile row, for example "Win 15" or "Android 15".
function shortOs(config: DeviceConfig): string {
  const data = config.navigator.userAgentData;
  const platform = data.platform === "Windows" ? "Win" : data.platform;
  const major = majorVersion(data.platformVersion);
  return major.length > 0 ? `${platform} ${major}` : platform;
}

export function deviceLabel(config: DeviceConfig, os: string): DeviceLabel {
  return {
    os,
    osShort: shortOs(config),
    chromeVersion: majorVersion(config.chromeVersion),
    formFactor: formFactorOf(config),
  };
}

function isStale(collectedAt: string, freshnessWindowDays: number, now: Date): boolean {
  const collected = Date.parse(collectedAt);
  if (Number.isNaN(collected)) return false;
  const ageDays = (now.getTime() - collected) / (1000 * 60 * 60 * 24);
  return ageDays > freshnessWindowDays;
}

// A launch claims the major of its engine (engine-version-updates spec D14), so a
// read model passes that major. null keeps the major the row was generated with.
export function deviceSummary(
  row: DeviceRow,
  freshnessWindowDays: number,
  now = new Date(),
  engineMajor: number | null = null,
): DeviceSummary {
  return {
    id: row.id,
    deviceClass: row.deviceClass,
    os: row.os,
    chromeVersion: engineMajor === null ? majorVersion(row.chromeVersion) : String(engineMajor),
    formFactor: formFactorOf(row.config),
    source: row.source,
    collectedAt: row.collectedAt,
    stale: isStale(row.collectedAt, freshnessWindowDays, now),
    needsVersionBump: row.needsVersionBump,
    complete: row.complete,
  };
}

export function deviceDetail(
  row: DeviceRow,
  freshnessWindowDays: number,
  now = new Date(),
  engineMajor: number | null = null,
): DeviceDetail {
  return { ...deviceSummary(row, freshnessWindowDays, now, engineMajor), config: row.config };
}

export function deviceLabelFromRow(row: DeviceRow, engineMajor: number | null = null): DeviceLabel {
  const label = deviceLabel(row.config, row.os);
  return engineMajor === null ? label : { ...label, chromeVersion: String(engineMajor) };
}
