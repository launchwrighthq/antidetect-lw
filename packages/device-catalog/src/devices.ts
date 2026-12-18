import { join } from "node:path";
import { DEFAULT_DATA_DIR, jsonFileNames, readJsonFile } from "./dataDir.ts";
import { checkDeviceFile } from "./deviceFile.ts";
import { checkHostSignalIds } from "./hostSignals.ts";
import { isComplete, loadProfiles } from "./profiles.ts";
import { checkRefreshRateIds } from "./refreshRates.ts";
import type { CatalogDeviceFile } from "./types.ts";

// Every device file of <dataDir>/devices, retired ones included, sorted by file
// name. complete marks the devices of the random pool (hardware-leaks spec D12).
export function loadDevices(dataDir: string = DEFAULT_DATA_DIR): CatalogDeviceFile[] {
  const dir = join(dataDir, "devices");
  const profiles = loadProfiles(dataDir);
  const devices = jsonFileNames(dir).map((name) => checkDeviceFile(readJsonFile(dir, name, "device"), name));
  const ids = devices.map((device) => device.id);
  checkHostSignalIds(ids, profiles.hostSignals);
  checkRefreshRateIds(ids, profiles.refreshRates);
  return devices.map((device) => ({ ...device, complete: isComplete(device, profiles) }));
}
