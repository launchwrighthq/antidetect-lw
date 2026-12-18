// Pure filter logic for the device picker (spec section 2.6). The picker filters
// the device database by OS, class, Chrome version and freshness. Freshness is a
// stored flag on each device summary; the daemon sets it from the policy window.

import type { DeviceFilter, DeviceSummary } from "../api/types.ts";

export const emptyDeviceFilter: DeviceFilter = {
  os: null,
  deviceClass: null,
  chromeVersion: null,
  freshness: "all",
  search: "",
};

export function filterDevices(devices: DeviceSummary[], filter: DeviceFilter): DeviceSummary[] {
  const needle = filter.search.trim().toLowerCase();
  return devices.filter((device) => {
    if (filter.os !== null && device.os !== filter.os) return false;
    if (filter.deviceClass !== null && device.deviceClass !== filter.deviceClass) return false;
    if (filter.chromeVersion !== null && majorVersion(device.chromeVersion) !== filter.chromeVersion) {
      return false;
    }
    if (filter.freshness === "fresh" && device.stale) return false;
    if (filter.freshness === "stale" && !device.stale) return false;
    if (needle.length === 0) return true;
    return matchesText(device, needle);
  });
}

function matchesText(device: DeviceSummary, needle: string): boolean {
  const haystack = [device.deviceClass, device.os, device.chromeVersion, device.source]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

export function majorVersion(chromeVersion: string): string {
  const major = chromeVersion.split(".")[0];
  return major ?? chromeVersion;
}

export function distinct<T>(values: T[]): T[] {
  return [...new Set(values)];
}

export function deviceFacets(devices: DeviceSummary[]): {
  os: string[];
  deviceClass: string[];
  chromeVersion: string[];
} {
  return {
    os: distinct(devices.map((device) => device.os)).sort(),
    deviceClass: distinct(devices.map((device) => device.deviceClass)).sort(),
    chromeVersion: distinct(devices.map((device) => majorVersion(device.chromeVersion))).sort(),
  };
}
