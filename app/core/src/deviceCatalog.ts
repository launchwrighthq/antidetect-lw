// The catalog of real devices that ships with the app, read from the
// @antidetect/device-catalog package and rendered at the newest release-file
// major. A launch applies the release of its own engine (engineRelease.ts).
// The catalog backs the hardware presets, adds its rows to the device list, and
// is the pool a name-only profile draws its random device from. A retired device
// stays loadable by id, so a bound profile still launches, but leaves the lists.

import { randomInt } from "node:crypto";
import type { DeviceConfig, NewProfileDevice } from "@antidetect/contracts";
import {
  availableMajors,
  DEFAULT_DATA_DIR,
  loadDevices,
  loadLaunchDates,
  loadProfiles,
  loadReleases,
  releaseFor,
  render,
  type CatalogDeviceFile,
  type DeviceClass,
} from "@antidetect/device-catalog";
import type { DeviceDb, DeviceQuery, DeviceRow } from "./deviceDb.ts";
import { formFactorOf } from "./deviceReadModel.ts";

export type { DeviceClass };

export interface CatalogDevice {
  id: string;
  label: string;
  class: DeviceClass;
  platform: string;
  source: string;
  retired: boolean;
  // The catalog flag: the device has both an OS profile and a GPU profile.
  complete: boolean;
  deviceConfig: DeviceConfig;
}

// The device_class names of the device database (data/src/antidetect_data/knowledge.py).
const DEVICE_CLASS_BY_PLATFORM: Record<string, string> = {
  Windows: "windows-desktop",
  macOS: "mac-laptop",
  Linux: "linux-desktop",
  Android: "android-phone",
};

function toCatalogDevice(device: CatalogDeviceFile, deviceConfig: DeviceConfig): CatalogDevice {
  const { id, label, platform, source, complete } = device;
  return { id, label, class: device.class, platform, source, retired: device.retired === true, complete, deviceConfig };
}

// Load, check and render every catalog device, by default at the newest release
// major. A broken file or a missing release stops the core at start rather than at a launch.
export function loadDeviceCatalog(dataDir: string = DEFAULT_DATA_DIR, major?: number): CatalogDevice[] {
  const releases = loadReleases(dataDir);
  const renderMajor = major ?? availableMajors(releases).at(-1);
  if (renderMajor === undefined) throw new Error(`the device catalog ${dataDir} holds no Chrome release file`);
  releaseFor(releases, renderMajor);
  const profiles = loadProfiles(dataDir);
  const launchDates = loadLaunchDates(dataDir);
  return loadDevices(dataDir).map((device) => toCatalogDevice(device, render(device, renderMajor, releases, profiles, launchDates)));
}

function toRow(device: CatalogDevice): DeviceRow {
  const version = device.deviceConfig.chromeVersion;
  return {
    id: device.id,
    deviceClass: DEVICE_CLASS_BY_PLATFORM[device.platform]!,
    os: device.platform,
    chromeVersion: version,
    validVersionMin: version,
    validVersionMax: version,
    source: device.source.startsWith("browserstack") ? "collector" : "import",
    collectedAt: "2026-11-19T00:00:00.000Z",
    needsVersionBump: false,
    complete: device.complete,
    config: device.deviceConfig,
  };
}

function matches(row: DeviceRow, query: DeviceQuery): boolean {
  if (query.os && row.os !== query.os) return false;
  if (query.deviceClass && row.deviceClass !== query.deviceClass) return false;
  if (query.chromeVersion && !row.chromeVersion.startsWith(query.chromeVersion)) return false;
  if (query.search) {
    const needle = query.search.toLowerCase();
    if (!`${row.deviceClass} ${row.os} ${row.id}`.toLowerCase().includes(needle)) return false;
  }
  return true;
}

// The device database plus the catalog. A database row wins over a catalog row
// with the same id, so a collected device can replace a shipped one.
export function withCatalog(base: DeviceDb, catalog: readonly CatalogDevice[]): DeviceDb {
  const rows = new Map(catalog.map((device) => [device.id, toRow(device)]));
  const retired = new Set(catalog.filter((device) => device.retired).map((device) => device.id));
  return {
    getConfig: (id) => base.getConfig(id) ?? rows.get(id)?.config ?? null,
    getRow: (id) => base.getRow(id) ?? rows.get(id) ?? null,
    listRows(query: DeviceQuery = {}): DeviceRow[] {
      const own = base.listRows(query);
      const ownIds = new Set(own.map((row) => row.id));
      const shipped = [...rows.values()].filter(
        (row) => !retired.has(row.id) && !ownIds.has(row.id) && matches(row, query),
      );
      return [...own, ...shipped];
    },
    close: () => base.close(),
  };
}

// The pool of a profile created with no device: every complete device on every
// host, narrowed to one form factor by the setting newProfileDevice. A retired
// device never reaches the list.
export function inNewProfilePool(row: DeviceRow, kind: NewProfileDevice): boolean {
  if (!row.complete) return false;
  return kind === "random" || formFactorOf(row.config) === (kind === "random-mobile" ? "mobile" : "desktop");
}

export function noDeviceForSettingMessage(kind: Exclude<NewProfileDevice, "random">): string {
  const formFactor = kind === "random-mobile" ? "mobile" : "desktop";
  return `no complete ${formFactor} device in the device list; set New profile device in Settings to another value, or pick a device`;
}

// A uniformly random device id from the pool of the kind, null for an empty pool.
export function randomDeviceId(devices: DeviceDb, kind: NewProfileDevice = "random"): string | null {
  const rows = devices.listRows().filter((row) => inNewProfilePool(row, kind));
  return rows.length > 0 ? rows[randomInt(rows.length)]!.id : null;
}
