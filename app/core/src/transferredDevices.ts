// The device resolver with the transferred devices (profile-backup-transfer spec
// 2.7, D6). An id resolves in devices.db, then the shipped catalog, then the copy a
// restore carried. A transferred device never lists, so the device list and the
// random pool exclude it, like a retired catalog device.

import type { DeviceConfig } from "@antidetect/contracts";
import type { DeviceDb, DeviceRow } from "./deviceDb.ts";
import { carriesProfiles } from "./deviceDb.ts";
import { missingHostSignals } from "./storageVolume.ts";
import type { TransferredDevice, TransferredDeviceStore } from "./transfer/transferredDeviceStore.ts";

export type TransferredDeviceReader = Pick<TransferredDeviceStore, "get">;

// The source row when the archive carried one, else the fields the copy names.
export function transferredRow(device: TransferredDevice): DeviceRow {
  if (device.row) return { ...device.row, config: device.config };
  return {
    id: device.id,
    deviceClass: "transferred",
    os: device.os,
    chromeVersion: device.chromeVersion,
    validVersionMin: device.chromeVersion,
    validVersionMax: device.chromeVersion,
    source: "import",
    collectedAt: device.createdAt,
    needsVersionBump: false,
    complete: carriesProfiles(device.config),
    config: device.config,
  };
}

// A config of devices.db or the catalog that lacks a storage or bluetooth block
// takes that block from the transferred copy of the same id, which a restore keeps
// for it (host-signal-consistency spec 2.6, D6). A config with both blocks reads
// no transferred row, so a catalog device costs no query.
function resolvedConfig(own: DeviceConfig | null, carried: () => DeviceConfig | undefined): DeviceConfig | null {
  if (own?.storage && own.bluetooth) return own;
  const copy = carried();
  if (!own) return copy ?? null;
  return copy ? { ...own, ...missingHostSignals(own, copy) } : own;
}

export function withTransferredDevices(base: DeviceDb, store: TransferredDeviceReader): DeviceDb {
  return {
    getConfig: (id) => resolvedConfig(base.getConfig(id), () => store.get(id)?.config),
    getRow(id) {
      const own = base.getRow(id);
      if (own) return own;
      const carried = store.get(id);
      return carried ? transferredRow(carried) : null;
    },
    listRows: (query) => base.listRows(query),
    close: () => base.close(),
  };
}
