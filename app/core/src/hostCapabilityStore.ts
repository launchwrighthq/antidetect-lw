// The host capability record of each engine binary (hardware-leaks spec 2.9),
// in the host_capabilities table of contracts/db/app-schema.sql. A binary is one
// path, modification time and size, so a rebuilt engine is probed again.

import type { Db } from "@antidetect/profiles";
import { HOST_PROBE_VERSION, type HostCapabilities } from "./hostProbe.ts";

export interface EngineBinaryKey {
  path: string;
  mtimeMs: number;
  size: number;
}

export interface HostCapabilityRecord {
  key: EngineBinaryKey;
  probedAt: string;
  // HOST_PROBE_VERSION of the probe that wrote the record; 1 before the field.
  probeVersion: number;
  capabilities: HostCapabilities;
}

// The probe version rides in capabilities_json, so the table keeps its columns.
interface StoredCapabilities extends HostCapabilities {
  probeVersion?: number;
}

interface Row {
  probed_at: string;
  capabilities_json: string;
}

export class HostCapabilityStore {
  constructor(private readonly db: Db) {}

  get(key: EngineBinaryKey): HostCapabilityRecord | null {
    const row = this.db
      .prepare(
        "SELECT probed_at, capabilities_json FROM host_capabilities WHERE engine_path = ? AND engine_mtime_ms = ? AND engine_size = ?",
      )
      .get(key.path, Math.trunc(key.mtimeMs), key.size) as Row | undefined;
    if (!row) return null;
    const { probeVersion, ...capabilities } = JSON.parse(row.capabilities_json) as StoredCapabilities;
    return { key, probedAt: row.probed_at, probeVersion: probeVersion ?? 1, capabilities };
  }

  // The record of an older build of the same path goes; it can no longer run.
  put(record: Omit<HostCapabilityRecord, "probeVersion">): void {
    const { key } = record;
    const stored: StoredCapabilities = { ...record.capabilities, probeVersion: HOST_PROBE_VERSION };
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM host_capabilities WHERE engine_path = ?").run(key.path);
      this.db
        .prepare(
          "INSERT INTO host_capabilities (engine_path, engine_mtime_ms, engine_size, probed_at, capabilities_json) VALUES (?, ?, ?, ?, ?)",
        )
        .run(key.path, Math.trunc(key.mtimeMs), key.size, record.probedAt, JSON.stringify(stored));
    })();
  }
}
