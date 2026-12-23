// Build the manifest.json of an archive (profile-backup-transfer spec 2.2, 2.7)
// from the profile rows of a stopped, held profile.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import Database from "better-sqlite3";
import type { DeviceConfig, ProfileOptions } from "@antidetect/contracts";
import type { BrowserProfile, Db } from "@antidetect/profiles";
import type { DeviceDb } from "../deviceDb.ts";
import { unprocessable } from "../errors.ts";
import { deviceCatalog, deviceConfigForPreset } from "../hardwarePresets.ts";
import type { SettingsStore } from "../settingsStore.ts";
import { readLastVersion } from "../dataVersion.ts";
import type { EngineStore } from "../engineStore.ts";
import {
  ARCHIVE_FORMAT_VERSION,
  type ArchivedDevice,
  type ArchivedExtensions,
  type ArchivedProxyRule,
  type ArchivedSelfTest,
  type ArchiveManifest,
} from "./archiveManifest.ts";
import { archivedStatus, archivedTags } from "./labelArchive.ts";
import type { ProxyArchive } from "./proxyArchive.ts";

export interface ManifestDeps {
  db: Db;
  deviceDb: Pick<DeviceDb, "getConfig" | "getRow">;
  settings: Pick<SettingsStore, "installId" | "get">;
  engines: Pick<EngineStore, "latest">;
}

export interface ManifestInput {
  profile: BrowserProfile;
  options: ProfileOptions;
  keyKind: ArchiveManifest["keyKind"];
  cookieCount: number;
  totalFileSize: number;
  excludedRules: string[];
  proxy: ProxyArchive;
  proxyRules: ArchivedProxyRule[];
  extensions: ArchivedExtensions;
  createdAt: Date;
  live: boolean;
}

function archivedDevice(id: string, config: DeviceConfig, deviceDb: ManifestDeps["deviceDb"]): ArchivedDevice {
  const row = deviceDb.getRow(id);
  const catalogLabel = deviceCatalog.find((device) => device.id === id)?.label;
  const rowFields = row ? (({ config: _config, ...fields }) => fields)(row) : null;
  return {
    id,
    label: catalogLabel ?? id,
    os: row?.os ?? config.navigator.userAgentData.platform,
    chromeVersion: row?.chromeVersion ?? config.chromeVersion,
    row: rowFields,
    config,
  };
}

function devicesOf(profile: BrowserProfile, options: ProfileOptions, deviceDb: ManifestDeps["deviceDb"]): ArchiveManifest["devices"] {
  const boundConfig = deviceDb.getConfig(profile.deviceProfileId);
  if (!boundConfig) {
    throw unprocessable(`profile ${profile.id} binds device ${profile.deviceProfileId}, which is not on this machine, so the archive cannot carry it`);
  }
  const presetId = options.hardwarePresetId;
  const presetConfig = presetId ? (deviceConfigForPreset(presetId) ?? deviceDb.getConfig(presetId)) : null;
  if (presetId && !presetConfig) {
    throw unprocessable(`profile ${profile.id} uses hardware preset ${presetId}, which is not on this machine, so the archive cannot carry it`);
  }
  return {
    bound: archivedDevice(profile.deviceProfileId, boundConfig, deviceDb),
    preset: presetId && presetConfig ? archivedDevice(presetId, presetConfig, deviceDb) : null,
  };
}

// The row count of logins in Default/Login Data, read from a copy in memory
// with no decryption, so the profile folder stays unchanged. 0 when absent.
export async function savedPasswordCount(userDataDir: string): Promise<number> {
  let bytes: Buffer;
  try {
    bytes = await readFile(join(userDataDir, "Default", "Login Data"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  if (bytes.length === 0) return 0;
  const db = new Database(bytes, { readonly: true });
  try {
    const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'logins'").get();
    if (!table) return 0;
    return (db.prepare("SELECT COUNT(*) AS count FROM logins").get() as { count: number }).count;
  } finally {
    db.close();
  }
}

function groupOf(db: Db, groupId: string | undefined): ArchiveManifest["group"] {
  if (!groupId) return null;
  const row = db.prepare("SELECT name, color FROM groups WHERE id = ?").get(groupId) as
    | { name: string; color: string | null }
    | undefined;
  return row ? { name: row.name, color: row.color } : null;
}

function selfTestsOf(db: Db, profileId: string): ArchivedSelfTest[] {
  const rows = db
    .prepare("SELECT id, run_at, site, verdict, trust_score, detail_json FROM self_test_results WHERE profile_id = ? ORDER BY run_at")
    .all(profileId) as Array<{ id: string; run_at: string; site: string; verdict: string; trust_score: number | null; detail_json: string | null }>;
  return rows.map((row) => ({
    id: row.id,
    runAt: row.run_at,
    site: row.site,
    verdict: row.verdict,
    trustScore: row.trust_score,
    detailJson: row.detail_json,
  }));
}

// The engine version of the profile data: its Last Version file, else the Latest
// engine for a profile that never launched (engine-version-updates D13).
async function archiveEngineVersion(deps: ManifestDeps, userDataDir: string): Promise<string> {
  const dataVersion = await readLastVersion(userDataDir);
  if (dataVersion !== null) return dataVersion;
  const latest = deps.engines.latest();
  if (!latest) throw unprocessable("no usable engine is installed, so the archive cannot name an engine version", { code: "engine_not_installed" });
  return latest.version;
}

export async function buildManifest(deps: ManifestDeps, input: ManifestInput): Promise<ArchiveManifest> {
  const { userDataDir, ...profile } = input.profile;
  const settings = deps.settings.get();
  const statusLabel = archivedStatus(deps.db, input.profile.status);
  return {
    formatVersion: ARCHIVE_FORMAT_VERSION,
    appVersion: settings.engineVersion,
    engineChromiumVersion: await archiveEngineVersion(deps, userDataDir),
    sourceOs: process.platform,
    sourceInstallId: deps.settings.installId(),
    createdAt: input.createdAt.toISOString(),
    keyKind: input.keyKind,
    profile,
    options: input.options,
    group: groupOf(deps.db, input.profile.groupId),
    proxy: input.proxy.proxy,
    proxyRules: input.proxyRules,
    devices: devicesOf(input.profile, input.options, deps.deviceDb),
    cookieCount: input.cookieCount,
    savedPasswordCount: await savedPasswordCount(userDataDir),
    totalFileSize: input.totalFileSize,
    excludedRules: input.excludedRules,
    secretNames: input.proxy.secretNames,
    selfTestResults: selfTestsOf(deps.db, input.profile.id),
    extensions: input.extensions,
    live: input.live,
    tags: archivedTags(input.profile),
    ...(statusLabel ? { statusLabel } : {}),
  };
}
