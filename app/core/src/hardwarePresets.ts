// The hardware preset library (spec section 2.5, option 2, D23). A preset is a
// real device from the catalog (deviceCatalog.ts): picking one fills the whole
// device config, so the operator chooses a machine, not a field.
// launchDevice.ts builds a profile's device config from its preset at launch.

import type { DeviceConfig } from "@antidetect/contracts";
import type { DeviceDb } from "./deviceDb.ts";
import { loadDeviceCatalog, type CatalogDevice, type DeviceClass } from "./deviceCatalog.ts";

export type { DeviceClass };

export interface HardwarePreset {
  id: string;
  label: string;
  class: DeviceClass;
  platform: string;
  deviceConfig: DeviceConfig;
}

function toPreset(device: CatalogDevice): HardwarePreset {
  return {
    id: device.id,
    label: device.label,
    class: device.class,
    platform: device.platform,
    deviceConfig: device.deviceConfig,
  };
}

// Read once at module load; buildCore merges the same list into the device list.
export const deviceCatalog: readonly CatalogDevice[] = loadDeviceCatalog();

// The presets an operator can pick: every catalog device that is not retired.
export function listedPresets(catalog: readonly CatalogDevice[]): HardwarePreset[] {
  return catalog.filter((device) => !device.retired).map(toPreset);
}

export const hardwarePresets: readonly HardwarePreset[] = listedPresets(deviceCatalog);

export function listPresets(): HardwarePreset[] {
  return [...hardwarePresets];
}

// The device config a preset fills, or null when no catalog device carries the
// id. A retired device still fills it, so a profile bound to one still launches.
export function deviceConfigForPreset(presetId: string): DeviceConfig | null {
  const device = deviceCatalog.find((item) => item.id === presetId);
  return device ? device.deviceConfig : null;
}

// The catalog first, then the device resolver, which ends with the copy a restore
// carried (profile-backup-transfer spec 2.7). null when neither holds the id.
export function presetConfig(presetId: string, deviceDb: Pick<DeviceDb, "getConfig">): DeviceConfig | null {
  return deviceConfigForPreset(presetId) ?? deviceDb.getConfig(presetId);
}
