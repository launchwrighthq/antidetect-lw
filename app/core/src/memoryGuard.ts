// The available memory a batch launch item checks first (bulk-actions spec 2.5,
// D5). Linux reports MemAvailable in /proc/meminfo, which counts reclaimable
// cache; os.freemem() is the figure on other platforms.

import { readFile } from "node:fs/promises";
import { freemem } from "node:os";

export function memAvailableBytes(meminfo: string): number | null {
  const match = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo);
  return match ? Number(match[1]) * 1024 : null;
}

export async function availableMemoryBytes(): Promise<number> {
  if (process.platform !== "linux") return freemem();
  const meminfo = await readFile("/proc/meminfo", "utf8");
  return memAvailableBytes(meminfo) ?? freemem();
}
