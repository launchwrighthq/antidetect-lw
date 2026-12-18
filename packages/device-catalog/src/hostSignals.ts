// data/host-signals.json: the disk sizes and the Bluetooth state of each device
// (host-signal-consistency spec 2.4, D3). The device files are locked, so these
// values live beside them and render joins them into the config. The Python
// reader in python/antidetect_device_catalog/host_signals.py runs the same checks.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DeviceConfig } from "@antidetect/contracts";
import { DEFAULT_DATA_DIR, readJsonFile } from "./dataDir.ts";
import type { HostSignalEntry } from "./types.ts";

export const HOST_SIGNAL_FILE = "host-signals.json";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function entryErrors(id: string, entry: unknown): string[] {
  if (!isObject(entry)) return [`entry ${id} must be an object`];
  const errors: string[] = [];
  const sizes = entry.capacityGB;
  const valid = Array.isArray(sizes) && sizes.length > 0 && sizes.every((size) => Number.isInteger(size) && size > 0);
  if (!valid) errors.push(`invalid field ${id}.capacityGB, expected a list of positive whole numbers`);
  if (typeof entry.bluetooth !== "boolean") errors.push(`invalid field ${id}.bluetooth`);
  if (typeof entry.source !== "string" || entry.source === "") errors.push(`invalid field ${id}.source`);
  return errors;
}

export function checkHostSignals(value: unknown): Map<string, HostSignalEntry> {
  if (!isObject(value)) throw new Error(`host signal file ${HOST_SIGNAL_FILE} must hold a JSON object`);
  const errors = Object.entries(value).flatMap(([id, entry]) => entryErrors(id, entry));
  if (errors.length > 0) throw new Error(`host signal file ${HOST_SIGNAL_FILE} is invalid: ${errors.join("; ")}`);
  return new Map(Object.entries(value as Record<string, HostSignalEntry>));
}

// null for a data folder without the file: its devices render without the blocks.
export function loadHostSignals(dataDir: string = DEFAULT_DATA_DIR): Map<string, HostSignalEntry> | null {
  if (!existsSync(join(dataDir, HOST_SIGNAL_FILE))) return null;
  return checkHostSignals(readJsonFile(dataDir, HOST_SIGNAL_FILE, "host signal"));
}

// Every device needs an entry, and every entry needs a device.
export function checkHostSignalIds(deviceIds: readonly string[], hostSignals: ReadonlyMap<string, HostSignalEntry> | null): void {
  if (!hostSignals) return;
  const known = new Set(deviceIds);
  const problems = [
    ...deviceIds.filter((id) => !hostSignals.has(id)).map((id) => `device ${id} has no entry`),
    ...[...hostSignals.keys()].filter((id) => !known.has(id)).map((id) => `entry ${id} names no device`),
  ];
  if (problems.length > 0) throw new Error(`host signal file ${HOST_SIGNAL_FILE} is invalid: ${problems.join("; ")}`);
}

export function hostSignalFields(
  deviceId: string,
  hostSignals: ReadonlyMap<string, HostSignalEntry> | null,
): Pick<DeviceConfig, "storage" | "bluetooth"> {
  if (!hostSignals) return {};
  const entry = hostSignals.get(deviceId);
  if (!entry) throw new Error(`host signal file ${HOST_SIGNAL_FILE} is invalid: device ${deviceId} has no entry`);
  return { storage: { capacityGB: [...entry.capacityGB] }, bluetooth: { adapterPresent: entry.bluetooth } };
}
