// The Chrome release files (spec 2.4): releases/chrome-<major>.json.

import { join } from "node:path";
import { DEFAULT_DATA_DIR, jsonFileNames, readJsonFile } from "./dataDir.ts";
import { isIsoDate } from "./isoDate.ts";
import type { ChromeRelease, ReleaseSet } from "./types.ts";

const RELEASE_FILE = /^chrome-(\d+)\.json$/;
const OBJECT_FIELDS = ["userAgent", "plugins", "mimeTypes", "impersonate"] as const;

function checkRelease(value: unknown, fileName: string, major: number): ChromeRelease {
  const release = value as Partial<ChromeRelease>;
  const errors: string[] = [];
  if (release.major !== major) errors.push(`field major must be ${major}`);
  if (typeof release.fullVersion !== "string" || !release.fullVersion.startsWith(`${major}.`)) {
    errors.push(`field fullVersion must start with ${major}.`);
  }
  if (!isIsoDate(release.stableDate)) errors.push("field stableDate must be a date YYYY-MM-DD");
  if (!Array.isArray(release.brands)) errors.push("missing field brands");
  if (!Array.isArray(release.fullVersionList)) errors.push("missing field fullVersionList");
  for (const field of OBJECT_FIELDS) {
    if (typeof release[field] !== "object" || release[field] === null) errors.push(`missing field ${field}`);
  }
  if (errors.length > 0) throw new Error(`release file ${fileName} is invalid: ${errors.join("; ")}`);
  return release as ChromeRelease;
}

export function loadReleases(dataDir: string = DEFAULT_DATA_DIR): ReleaseSet {
  const dir = join(dataDir, "releases");
  const releases = new Map<number, ChromeRelease>();
  for (const name of jsonFileNames(dir)) {
    const match = RELEASE_FILE.exec(name);
    if (!match) throw new Error(`release file ${name} must be named chrome-<major>.json`);
    const major = Number(match[1]);
    releases.set(major, checkRelease(readJsonFile(dir, name, "release"), name, major));
  }
  return releases;
}

export function availableMajors(releases: ReleaseSet): number[] {
  return [...releases.keys()].sort((a, b) => a - b);
}

export function releaseFor(releases: ReleaseSet, major: number): ChromeRelease {
  const release = releases.get(major);
  if (!release) {
    throw new Error(
      `no Chrome release ${major} in the device catalog; available: ${availableMajors(releases).join(", ")}`,
    );
  }
  return release;
}
