// The transferred_devices table (profile-backup-transfer spec 2.7, D6). A restore
// writes the device config that an archive carried when this machine has no device
// of that id. The core only reads devices.db, so the copy lives in the app database.

import type { DeviceConfig } from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";
import type { DeviceRow } from "../deviceDb.ts";
import { missingHostSignals } from "../storageVolume.ts";

// The row fields of the source, without the config. null when the source had none.
export type TransferredRowFields = Omit<DeviceRow, "config">;

export interface TransferredDevice {
  id: string;
  label: string;
  os: string;
  chromeVersion: string;
  row: TransferredRowFields | null;
  config: DeviceConfig;
  createdAt: string;
}

interface RawRow {
  id: string;
  label: string;
  os: string;
  chrome_version: string;
  row_json: string | null;
  config_json: string;
  created_at: string;
}

function toDevice(raw: RawRow): TransferredDevice {
  return {
    id: raw.id,
    label: raw.label,
    os: raw.os,
    chromeVersion: raw.chrome_version,
    row: raw.row_json === null ? null : (JSON.parse(raw.row_json) as TransferredRowFields),
    config: JSON.parse(raw.config_json) as DeviceConfig,
    createdAt: raw.created_at,
  };
}

export class TransferredDeviceStore {
  constructor(private readonly db: Db) {}

  get(id: string): TransferredDevice | null {
    const raw = this.db
      .prepare("SELECT id, label, os, chrome_version, row_json, config_json, created_at FROM transferred_devices WHERE id = ?")
      .get(id) as RawRow | undefined;
    return raw ? toDevice(raw) : null;
  }

  // A second restore of the same device keeps the first copy, so a profile that
  // already launches with it never changes its fingerprint.
  insert(device: TransferredDevice): void {
    this.db
      .prepare(
        `INSERT INTO transferred_devices (id, label, os, chrome_version, row_json, config_json, created_at)
         VALUES (@id, @label, @os, @chrome_version, @row_json, @config_json, @created_at)
         ON CONFLICT(id) DO NOTHING`,
      )
      .run({
        id: device.id,
        label: device.label,
        os: device.os,
        chrome_version: device.chromeVersion,
        row_json: device.row === null ? null : JSON.stringify(device.row),
        config_json: JSON.stringify(device.config),
        created_at: device.createdAt,
      });
  }

  // Keeps the storage and bluetooth blocks of an archived device that this machine
  // holds without them (host-signal-consistency spec 2.6, D6). A machine with no
  // row of that id gets the archived copy, and a row without a block gets the
  // block. Every other field of an existing row stays. Returns the undo.
  fillHostSignals(device: TransferredDevice): () => void {
    const existing = this.get(device.id);
    if (!existing) {
      this.insert(device);
      return () => this.db.prepare("DELETE FROM transferred_devices WHERE id = ?").run(device.id);
    }
    const setConfig = (config: DeviceConfig) =>
      this.db.prepare("UPDATE transferred_devices SET config_json = ? WHERE id = ?").run(JSON.stringify(config), device.id);
    setConfig({ ...existing.config, ...missingHostSignals(existing.config, device.config) });
    return () => setConfig(existing.config);
  }
}
