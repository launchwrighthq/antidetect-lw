// The profile join of a device database row (hardware-leaks spec 2.8, A9). A row
// has no catalog device file, so the core joins it at read time to the OS profile
// and the GPU profile, by the keys of a catalog device. The database file keeps
// its stored config: every replica reads the same profiles from the package.

import type { DeviceConfig } from "@antidetect/contracts";
import { joinProfiles, profilesFor, type CatalogProfiles } from "@antidetect/device-catalog";
import { carriesProfiles, type DeviceDb, type DeviceRow } from "./deviceDb.ts";

type RowSource = DeviceRow["source"];

// A row that already carries the profile fields keeps them: a collector measured them.
function joined(config: DeviceConfig, source: RowSource, profiles: CatalogProfiles): DeviceConfig {
  if (carriesProfiles(config)) return config;
  const found = profilesFor({ platform: config.navigator.userAgentData.platform, device: config }, profiles);
  if (found.os === null || found.gpu === null) return config;
  return joinProfiles(config, found, source === "generator" ? "profile" : "own");
}

function joinedRow(row: DeviceRow, profiles: CatalogProfiles): DeviceRow {
  const config = joined(row.config, row.source, profiles);
  return { ...row, config, complete: carriesProfiles(config) };
}

export function withProfileJoin(base: DeviceDb, profiles: CatalogProfiles): DeviceDb {
  return {
    getConfig(id) {
      const row = base.getRow(id);
      return row ? joined(row.config, row.source, profiles) : null;
    },
    getRow(id) {
      const row = base.getRow(id);
      return row ? joinedRow(row, profiles) : null;
    },
    listRows: (query) => base.listRows(query).map((row) => joinedRow(row, profiles)),
    close: () => base.close(),
  };
}
