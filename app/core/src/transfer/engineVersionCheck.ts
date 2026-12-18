// The engine check of a restore (profile-backup-transfer spec 2.8, D7). Chromium
// cannot open profile files from a newer major, so an archive from a newer engine
// than the newest installed one is refused (engine-version-updates D13). An older
// or equal major restores, and Chromium migrates the files.

import { unprocessable } from "../errors.ts";

export interface EngineCheck {
  archive: string;
  target: string;
  tooOld: boolean;
}

export function chromeMajor(version: string): number {
  const major = Number(version.split(".")[0]);
  if (!Number.isInteger(major) || major <= 0) {
    throw unprocessable(`the archive names engine version ${JSON.stringify(version)}, which has no Chromium major`, {
      code: "archive_damaged",
    });
  }
  return major;
}

// target is the newest installed engine; null when no usable engine is installed.
export function checkEngine(archiveVersion: string, target: { version: string; major: number } | null): EngineCheck {
  const major = chromeMajor(archiveVersion);
  if (target === null) return { archive: archiveVersion, target: "none", tooOld: true };
  return { archive: archiveVersion, target: target.version, tooOld: major > target.major };
}

export function refuseNewerEngine(check: EngineCheck): void {
  if (!check.tooOld) return;
  throw unprocessable(
    `the archive comes from engine ${check.archive}, newer than the newest installed engine ${check.target}; install a newer engine with tools/engine-install.sh first`,
    { code: "engine_too_old", fields: { archiveEngine: check.archive, targetEngine: check.target } },
  );
}
