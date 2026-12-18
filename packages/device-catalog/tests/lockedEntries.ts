// The lock of the per-device entry files in data/profiles.lock.json, read the way the Python
// lock.py writes it.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_DATA_DIR } from "../src/index.ts";

// The canonical hash of the Python lock for a flat entry: sorted keys, no spaces, UTF-8.
export function entryHash(entry: object): string {
  const sorted = Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)));
  return createHash("sha256").update(JSON.stringify(sorted), "utf8").digest("hex");
}

// The lock lines whose key starts with "<prefix>/".
export function lockedEntries(prefix: string): Record<string, string> {
  const lock = JSON.parse(readFileSync(join(DEFAULT_DATA_DIR, "profiles.lock.json"), "utf8")) as Record<string, string>;
  return Object.fromEntries(Object.entries(lock).filter(([key]) => key.startsWith(`${prefix}/`)));
}
