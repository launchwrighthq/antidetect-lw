// The device database read access (spec section 2.3). The Python data package
// owns writing it; the core service reads it to resolve a profile's bound device
// config at launch and to list devices for the picker. openDeviceDb applies the
// device schema with CREATE TABLE IF NOT EXISTS, so a missing file starts empty
// and an existing file keeps its rows. The handle is owned by the service
// instance, never a module variable (instance-agnostic).

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import Database from "better-sqlite3";
import { validateDeviceConfig, type DeviceConfig } from "@antidetect/contracts";

const requireFromHere = createRequire(import.meta.url);

export interface DeviceRow {
  id: string;
  deviceClass: string;
  os: string;
  chromeVersion: string;
  validVersionMin: string;
  validVersionMax: string;
  source: "collector" | "generator" | "import";
  collectedAt: string;
  needsVersionBump: boolean;
  // Whether the config carries measured OS and GPU profile data. Only a
  // complete device enters the random pool (hardware-leaks spec D12).
  complete: boolean;
  config: DeviceConfig;
}

export interface DeviceQuery {
  os?: string;
  deviceClass?: string;
  chromeVersion?: string;
  search?: string;
}

export interface DeviceDb {
  getConfig(id: string): DeviceConfig | null;
  getRow(id: string): DeviceRow | null;
  listRows(query?: DeviceQuery): DeviceRow[];
  close(): void;
}

interface RawRow {
  id: string;
  device_class: string;
  os: string;
  chrome_version: string;
  valid_version_min: string;
  valid_version_max: string;
  source: string;
  collected_at: string;
  config_json: string;
  needs_version_bump: number;
}

const SELECT_COLUMNS =
  "id, device_class, os, chrome_version, valid_version_min, valid_version_max, source, collected_at, config_json, needs_version_bump";

function readDeviceSchemaSql(): string {
  const schemaPath = requireFromHere.resolve("@antidetect/contracts/db/device-schema.sql");
  return readFileSync(schemaPath, "utf8");
}

function parseConfig(id: string, json: string): DeviceConfig {
  const value = JSON.parse(json) as unknown;
  const result = validateDeviceConfig(value);
  if (!result.valid) {
    throw new Error(`device ${id} has an invalid config: ${result.errors.join("; ")}`);
  }
  return value as DeviceConfig;
}

// A database row has no catalog device file to join, so it is complete when its
// config holds every field that the catalog render joins from the OS profile and
// the GPU profile.
export function carriesProfiles(config: DeviceConfig): boolean {
  const os = config.voices !== undefined && config.emojiFamily !== undefined && config.genericFonts !== undefined;
  return os && config.webgl2 !== undefined;
}

function toRow(raw: RawRow): DeviceRow {
  const config = parseConfig(raw.id, raw.config_json);
  return {
    id: raw.id,
    deviceClass: raw.device_class,
    os: raw.os,
    chromeVersion: raw.chrome_version,
    validVersionMin: raw.valid_version_min,
    validVersionMax: raw.valid_version_max,
    source: raw.source as DeviceRow["source"],
    collectedAt: raw.collected_at,
    needsVersionBump: raw.needs_version_bump !== 0,
    complete: carriesProfiles(config),
    config,
  };
}

export function openDeviceDb(dbPath: string): DeviceDb {
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(readDeviceSchemaSql());

  return {
    getConfig(id: string): DeviceConfig | null {
      const raw = db.prepare(`SELECT ${SELECT_COLUMNS} FROM device_profiles WHERE id = ?`).get(id) as
        | RawRow
        | undefined;
      return raw ? parseConfig(raw.id, raw.config_json) : null;
    },
    getRow(id: string): DeviceRow | null {
      const raw = db.prepare(`SELECT ${SELECT_COLUMNS} FROM device_profiles WHERE id = ?`).get(id) as
        | RawRow
        | undefined;
      return raw ? toRow(raw) : null;
    },
    listRows(query: DeviceQuery = {}): DeviceRow[] {
      const clauses: string[] = [];
      const params: Record<string, unknown> = {};
      if (query.os !== undefined && query.os !== "") {
        clauses.push("os = @os");
        params.os = query.os;
      }
      if (query.deviceClass !== undefined && query.deviceClass !== "") {
        clauses.push("device_class = @device_class");
        params.device_class = query.deviceClass;
      }
      if (query.chromeVersion !== undefined && query.chromeVersion !== "") {
        clauses.push("chrome_version LIKE @chrome_version");
        params.chrome_version = `${query.chromeVersion}%`;
      }
      if (query.search !== undefined && query.search !== "") {
        clauses.push("(device_class LIKE @search OR os LIKE @search)");
        params.search = `%${query.search}%`;
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const rows = db
        .prepare(`SELECT ${SELECT_COLUMNS} FROM device_profiles ${where} ORDER BY collected_at DESC, rowid DESC`)
        .all(params) as RawRow[];
      return rows.map(toRow);
    },
    close(): void {
      db.close();
    },
  };
}
