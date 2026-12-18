// The launch date of each phone and the offer rule (device-catalog spec 2.12).
// The Python launch.py gives the same answers and the same error text.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_DATA_DIR, readJsonFile } from "./dataDir.ts";
import { isIsoDate } from "./isoDate.ts";
import { availableMajors } from "./releases.ts";
import type { ChromeRelease, LaunchDate, LaunchDates, ReleaseSet } from "./types.ts";

const LAUNCH_FILE = "launch-dates.json";
const REQUIRED_FIELDS = ["launched", "announced", "source", "url"] as const;
const DATE_FIELDS = ["launched", "announced"] as const;

function checkEntry(deviceId: string, value: unknown, dataDir: string): LaunchDate {
  const where = `${LAUNCH_FILE}: ${deviceId}`;
  if (!existsSync(join(dataDir, "devices", `${deviceId}.json`))) throw new Error(`${where} has no device file`);
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${where} must be an object`);
  const entry = value as Partial<LaunchDate>;
  for (const field of REQUIRED_FIELDS) {
    if (typeof entry[field] !== "string" || entry[field] === "") throw new Error(`${where}: missing required field ${field}`);
  }
  for (const field of DATE_FIELDS) {
    if (!isIsoDate(entry[field])) throw new Error(`${where}: ${field} must be a date YYYY-MM-DD, not ${JSON.stringify(entry[field])}`);
  }
  const { launched, announced } = entry as LaunchDate;
  if (announced > launched) throw new Error(`${where}: announced ${announced} is later than launched ${launched}`);
  return entry as LaunchDate;
}

// A data folder without the file has no launch dates, so every release offers every device.
export function loadLaunchDates(dataDir: string = DEFAULT_DATA_DIR): LaunchDates {
  const dates = new Map<string, LaunchDate>();
  if (!existsSync(join(dataDir, LAUNCH_FILE))) return dates;
  const file = readJsonFile(dataDir, LAUNCH_FILE, "launch date");
  if (typeof file !== "object" || file === null || Array.isArray(file)) throw new Error(`${LAUNCH_FILE} must hold a JSON object`);
  for (const [deviceId, value] of Object.entries(file)) dates.set(deviceId, checkEntry(deviceId, value, dataDir));
  return dates;
}

// True when the device has no launch date, or launched on or before the stable
// date of the release. ISO dates compare as text.
export function isOffered(device: { id: string }, release: ChromeRelease, launchDates: LaunchDates): boolean {
  const launch = launchDates.get(device.id);
  return launch === undefined || launch.launched <= release.stableDate;
}

export function requireOffered(device: { id: string }, release: ChromeRelease, releases: ReleaseSet, launchDates: LaunchDates): void {
  if (isOffered(device, release, launchDates)) return;
  const majors = availableMajors(releases).filter((major) => isOffered(device, releases.get(major)!, launchDates));
  throw new Error(
    `${device.id} launched ${launchDates.get(device.id)!.launched}, after Chrome ${release.major} ` +
      `reached stable (${release.stableDate}); offered at: ${majors.join(", ") || "no release"}`,
  );
}
