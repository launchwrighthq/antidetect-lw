// Profile data moves forward only (engine-version-updates D13, 2.9). Chromium
// writes the version that last opened a user-data-dir into its "Last Version"
// file (chrome/browser/downgrade/downgrade_manager.cc). A launch on an older
// engine is refused; a launch on a newer major takes a snapshot first.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { InstalledEngine } from "./engineStore.ts";
import { CHROME_VERSION } from "./engineManifest.ts";
import { conflict } from "./errors.ts";

export const LAST_VERSION_FILE = "Last Version";

export async function readLastVersion(userDataDir: string): Promise<string | null> {
  const path = join(userDataDir, LAST_VERSION_FILE);
  let content: string;
  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`cannot read ${path}: ${(error as Error).message}`, { cause: error });
  }
  const version = content.trim();
  if (!CHROME_VERSION.test(version)) throw new Error(`${path} holds "${version}", which is not a Chrome version`);
  return version;
}

function parts(version: string): number[] {
  if (!CHROME_VERSION.test(version)) throw new Error(`"${version}" is not a Chrome version`);
  return version.split(".").map(Number);
}

// Negative when a is older than b, zero when equal, positive when newer.
export function compareChromeVersions(a: string, b: string): number {
  const left = parts(a);
  const right = parts(b);
  for (let index = 0; index < 4; index += 1) {
    const difference = left[index]! - right[index]!;
    if (difference !== 0) return difference;
  }
  return 0;
}

function majorOf(version: string): number {
  return parts(version)[0]!;
}

// fresh: no data yet. same: the engine major of the data, at that point or a
// newer one. upgrade: a newer major, so the data needs a snapshot first.
export function assertForward(dataVersion: string | null, engine: InstalledEngine): "fresh" | "same" | "upgrade" {
  if (dataVersion === null) return "fresh";
  if (compareChromeVersions(engine.version, dataVersion) < 0) {
    throw conflict(
      `the profile data was last opened by Chrome ${dataVersion}, and engine ${engine.version} is older; Chrome data moves forward only, so pick an engine of Chrome ${majorOf(dataVersion)} or newer, or restore the engine snapshot`,
      { code: "engine_downgrade", fields: { dataVersion, engineVersion: engine.version } },
    );
  }
  return engine.major > majorOf(dataVersion) ? "upgrade" : "same";
}
