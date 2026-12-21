// The settings table of the app database (spec section 3.1). It holds the
// freshness window, the MCP listen state, the autostart flag, the trash retention
// and the trash purge claim as key/value rows, so the state is shared and durable
// (instance-agnostic). get merges the stored rows over the config defaults. The
// data directory and the device database path come from the config and are
// read-only here. The Chromium version comes from the engine store
// (engine-version-updates spec 2.13), so CoreApi adds it; the update channel is
// gone (D17) and a stored row is ignored. The install id and the backup settings
// follow profile-backup-transfer spec 2.6 and 2.14.

import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import {
  BULK_LAUNCH_CONCURRENCY,
  DEFAULT_AGENT_DISPLAY,
  DEFAULT_NEW_PROFILE_DEVICE,
  DEFAULT_PROFILE_BAR_DOCK,
  DEFAULT_WINDOW_MODE,
  isAgentDisplay,
  isNewProfileDevice,
  isProfileBarDock,
  isWindowMode,
  NEW_PROFILE_DEVICES,
  PROFILE_BAR_DOCKS,
  type AgentDisplay,
  type NewProfileDevice,
  type ProfileBarDock,
  type WindowMode,
} from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";
import {
  BACKUP_INTERVALS_HOURS,
  DEFAULT_BACKUP_INTERVAL_HOURS,
  DEFAULT_BACKUP_KEEP,
  MAX_BACKUP_KEEP,
  defaultBackupFolder,
  type CoreConfig,
  type SettingsDefaults,
} from "./config.ts";
import { unprocessable } from "./errors.ts";
import { LEASE_RECOVERY_SECONDS } from "./proxySourceConfig.ts";
import type { TorEndpoint } from "./sessionManager.ts";
import { parseTorEndpoint } from "./torEndpoint.ts";
import { defaultExportFolder } from "./transfer/exportFolder.ts";
import type { BackupIntervalHours, BackupSettings } from "./transfer/transferTypes.ts";

export interface AppSettings extends BackupSettings {
  engineVersion: string;
  // The full version of the Latest engine, null with no usable engine.
  chromiumBaseVersion: string | null;
  freshnessWindowDays: number;
  mcpEnabled: boolean;
  mcpListenAddress: string;
  // The local TOR SOCKS endpoint as "host:port", "" for none (spec 2.5, option 3).
  torSocksEndpoint: string;
  // Start the background service at login (spec section 2.4, D21, R36). The Tauri
  // tray reads this; it defaults off.
  autostart: boolean;
  // An integer from 0 to 365; 0 turns the trash auto-purge off (organisation spec 2.8).
  trashRetentionDays: number;
  // Warm-up sessions this core runs at once, 1 to 4 (profile-warmup spec 2.3).
  // Per core: each session costs this core's memory.
  warmupConcurrency: number;
  // Launches in flight across batch jobs (bulk-actions spec 2.5, D4). 1 to 6.
  bulkLaunchConcurrency: number;
  // Where an agent launch with no display draws (agent-display spec 2.2).
  agentDisplay: AgentDisplay;
  // Why a hidden launch of the Latest engine cannot run on this host, or null.
  // Read-only, like chromiumBaseVersion.
  hiddenDisplayGap: string | null;
  // Separate windows or One window with the profile bar (one-window spec 2.2, D1).
  windowMode: WindowMode;
  // The side of the window group that the strip takes (one-window spec 2.12, D14).
  profileBarDock: ProfileBarDock;
  // The random device kind of a profile created with no device picked.
  newProfileDevice: NewProfileDevice;
  // A failed lease of a running profile retries, fail-closed, from the first gap in seconds,
  // doubling up to the longest gap. A profile policy field overrides each one.
  leaseRecovery: boolean;
  leaseRecoverySeconds: number;
  leaseRecoveryMaxSeconds: number;
  // A launch whose stored lease fails only on timeouts or network faults opens fail-closed and
  // recovers. An account or a profile setting overrides it.
  leaseLaunchRecovery: boolean;
  dataDir: string;
  deviceDbPath: string;
}

export type StoredSettings = Omit<AppSettings, "chromiumBaseVersion" | "hiddenDisplayGap">;

const FRESHNESS_KEY = "freshnessWindowDays";
const MCP_ENABLED_KEY = "mcpEnabled";
const MCP_ADDRESS_KEY = "mcpListenAddress";
const AUTOSTART_KEY = "autostart";
const TOR_SOCKS_KEY = "torSocksEndpoint";
const TRASH_RETENTION_KEY = "trashRetentionDays";
const TRASH_PURGE_CLAIM_KEY = "trashPurgeClaim";
const MAX_TRASH_RETENTION_DAYS = 365;

function checkTrashRetention(value: unknown): void {
  if (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_TRASH_RETENTION_DAYS) return;
  const message = `trashRetentionDays is an integer from 0 to ${MAX_TRASH_RETENTION_DAYS}, got ${JSON.stringify(value)}`;
  throw unprocessable(message, { code: "invalid_setting", fields: { setting: "trashRetentionDays" } });
}

const WARMUP_CONCURRENCY_KEY = "warmupConcurrency";
export const WARMUP_CONCURRENCY_RANGE = { min: 1, max: 4 } as const;

function isWarmupConcurrency(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= WARMUP_CONCURRENCY_RANGE.min &&
    value <= WARMUP_CONCURRENCY_RANGE.max
  );
}

// The last sync setup as JSON (window-synchronizer spec 2.12, D17). syncSetupStore.ts owns its shape.
const SYNC_SETUP_KEY = "syncSetup";
const BULK_LAUNCH_KEY = "bulkLaunchConcurrency";
const AGENT_DISPLAY_KEY = "agentDisplay";

function checkAgentDisplay(value: unknown): void {
  if (value === undefined || isAgentDisplay(value)) return;
  throw unprocessable(`agentDisplay ${JSON.stringify(value)} is not "hidden", "auto" or "visible"`, {
    code: "invalid_setting",
    fields: { setting: "agentDisplay" },
  });
}

function validBulkLaunch(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= BULK_LAUNCH_CONCURRENCY.min &&
    value <= BULK_LAUNCH_CONCURRENCY.max
  );
}

const WINDOW_MODE_KEY = "windowMode";
const PROFILE_BAR_DOCK_KEY = "profileBarDock";
const NEW_PROFILE_DEVICE_KEY = "newProfileDevice";

const LEASE_RECOVERY_KEY = "leaseRecovery";
const LEASE_RECOVERY_SECONDS_KEY = "leaseRecoverySeconds";
const LEASE_RECOVERY_MAX_KEY = "leaseRecoveryMaxSeconds";
const LEASE_LAUNCH_RECOVERY_KEY = "leaseLaunchRecovery";

export interface LeaseRecoverySettings {
  enabled: boolean;
  firstSeconds: number;
  maxSeconds: number;
  atLaunch: boolean;
}

function isWholeSeconds(value: unknown, min: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= LEASE_RECOVERY_SECONDS.max;
}

// Throws invalid_setting for a recovery field of the patch. The longest gap is checked against
// the first gap after the patch.
function checkLeaseRecoveryPatch(patch: Partial<StoredSettings>, current: LeaseRecoverySettings): void {
  const { min, max } = LEASE_RECOVERY_SECONDS;
  const refuse = (setting: string, message: string): never => {
    throw unprocessable(message, { code: "invalid_setting", fields: { setting } });
  };
  if (patch.leaseRecovery !== undefined && typeof patch.leaseRecovery !== "boolean") {
    refuse("leaseRecovery", `leaseRecovery ${JSON.stringify(patch.leaseRecovery)} is not a boolean; send true or false`);
  }
  if (patch.leaseLaunchRecovery !== undefined && typeof patch.leaseLaunchRecovery !== "boolean") {
    refuse("leaseLaunchRecovery", `leaseLaunchRecovery ${JSON.stringify(patch.leaseLaunchRecovery)} is not a boolean; send true or false`);
  }
  const first = patch.leaseRecoverySeconds ?? current.firstSeconds;
  if (patch.leaseRecoverySeconds !== undefined && !isWholeSeconds(first, min)) {
    refuse("leaseRecoverySeconds", `leaseRecoverySeconds ${JSON.stringify(first)} is not valid; send a whole number of seconds from ${min} to ${max}`);
  }
  const longest = patch.leaseRecoveryMaxSeconds ?? current.maxSeconds;
  if (!isWholeSeconds(longest, first)) {
    const setting = patch.leaseRecoveryMaxSeconds !== undefined ? "leaseRecoveryMaxSeconds" : "leaseRecoverySeconds";
    refuse(
      setting,
      `leaseRecoveryMaxSeconds ${JSON.stringify(longest)} is not valid with leaseRecoverySeconds ${first}; send a whole number of seconds from ${first} to ${max}`,
    );
  }
}

const INSTALL_ID_KEY = "installId";
const BACKUPS_ENABLED_KEY = "backupsEnabled";
const BACKUP_INTERVAL_KEY = "backupIntervalHours";
const BACKUP_KEEP_KEY = "backupKeep";
const BACKUP_FOLDER_KEY = "backupFolder";
const EXPORT_FOLDER_KEY = "exportFolder";

function invalidSetting(message: string): Error {
  return unprocessable(message, { code: "invalid_setting" });
}

function isInterval(value: unknown): value is BackupIntervalHours {
  return (BACKUP_INTERVALS_HOURS as readonly unknown[]).includes(value);
}

// Throws invalid_setting for a backup field that the PATCH body gives with a bad value.
function checkBackupPatch(patch: Partial<BackupSettings>): void {
  if (patch.backupsEnabled !== undefined && typeof patch.backupsEnabled !== "boolean") {
    throw invalidSetting("backupsEnabled is not a boolean; send true or false");
  }
  if (patch.backupIntervalHours !== undefined && !isInterval(patch.backupIntervalHours)) {
    throw invalidSetting(`backupIntervalHours ${String(patch.backupIntervalHours)} is not allowed; send 6, 12, 24 or 168`);
  }
  const keep = patch.backupKeep;
  if (keep !== undefined && !(Number.isInteger(keep) && keep >= 1 && keep <= MAX_BACKUP_KEEP)) {
    throw invalidSetting(`backupKeep ${String(keep)} is not allowed; send a whole number from 1 to ${MAX_BACKUP_KEEP}`);
  }
  for (const field of ["backupFolder", "exportFolder"] as const) {
    const value = patch[field];
    if (value !== undefined && (typeof value !== "string" || !isAbsolute(value))) {
      throw invalidSetting(`${field} ${JSON.stringify(value)} is not an absolute folder path; send a full path`);
    }
  }
}

export class SettingsStore {
  private readonly db: Db;
  private readonly config: CoreConfig;
  private readonly defaults: SettingsDefaults;

  constructor(db: Db, config: CoreConfig, defaults: SettingsDefaults) {
    this.db = db;
    this.config = config;
    this.defaults = defaults;
  }

  private read(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  private write(key: string, value: string): void {
    this.db
      .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, value);
  }

  freshnessWindowDays(): number {
    const stored = this.read(FRESHNESS_KEY);
    const value = stored === null ? this.defaults.freshnessWindowDays : Number(stored);
    return Number.isFinite(value) ? value : this.defaults.freshnessWindowDays;
  }

  trashRetentionDays(): number {
    const stored = this.read(TRASH_RETENTION_KEY);
    return stored === null ? this.defaults.trashRetentionDays : Number(stored);
  }

  // Takes the purge claim when it is absent or older than staleBefore (both ISO
  // 8601). One statement, so of two replicas that try at once only one wins.
  claimTrashPurge(now: string, staleBefore: string): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES (@key, @now)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE settings.value < @staleBefore`,
      )
      .run({ key: TRASH_PURGE_CLAIM_KEY, now, staleBefore });
    return result.changes === 1;
  }

  // The id of this install (spec 2.6). INSERT OR IGNORE, then a read, so two
  // core processes on one database agree on the first id written.
  installId(): string {
    this.db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)").run(INSTALL_ID_KEY, randomUUID());
    const id = this.read(INSTALL_ID_KEY);
    if (id === null) throw new Error("the settings table holds no installId right after its insert");
    return id;
  }

  backupSettings(): BackupSettings {
    const interval = Number(this.read(BACKUP_INTERVAL_KEY));
    const keep = Number(this.read(BACKUP_KEEP_KEY));
    return {
      backupsEnabled: this.read(BACKUPS_ENABLED_KEY) === "true",
      backupIntervalHours: isInterval(interval) ? interval : (DEFAULT_BACKUP_INTERVAL_HOURS as BackupIntervalHours),
      backupKeep: Number.isInteger(keep) && keep >= 1 && keep <= MAX_BACKUP_KEEP ? keep : DEFAULT_BACKUP_KEEP,
      backupFolder: this.read(BACKUP_FOLDER_KEY) ?? defaultBackupFolder(this.config.dataRoot),
      exportFolder: this.read(EXPORT_FOLDER_KEY) ?? defaultExportFolder(),
    };
  }

  warmupConcurrency(): number {
    const stored = this.read(WARMUP_CONCURRENCY_KEY);
    const value = stored === null ? this.defaults.warmupConcurrency : Number(stored);
    return isWarmupConcurrency(value) ? value : this.defaults.warmupConcurrency;
  }

  bulkLaunchConcurrency(): number {
    const stored = this.read(BULK_LAUNCH_KEY);
    const value = stored === null ? BULK_LAUNCH_CONCURRENCY.default : Number(stored);
    return validBulkLaunch(value) ? value : BULK_LAUNCH_CONCURRENCY.default;
  }

  // A missing or unknown row reads as the default (agent-display spec 3.1).
  agentDisplay(): AgentDisplay {
    const stored = this.read(AGENT_DISPLAY_KEY);
    return isAgentDisplay(stored) ? stored : DEFAULT_AGENT_DISPLAY;
  }

  windowMode(): WindowMode {
    const stored = this.read(WINDOW_MODE_KEY);
    return isWindowMode(stored) ? stored : DEFAULT_WINDOW_MODE;
  }

  profileBarDock(): ProfileBarDock {
    const stored = this.read(PROFILE_BAR_DOCK_KEY);
    return isProfileBarDock(stored) ? stored : DEFAULT_PROFILE_BAR_DOCK;
  }

  newProfileDevice(): NewProfileDevice {
    const stored = this.read(NEW_PROFILE_DEVICE_KEY);
    return isNewProfileDevice(stored) ? stored : DEFAULT_NEW_PROFILE_DEVICE;
  }

  // A missing or bad row reads as its default. The longest gap never reads below the first.
  leaseRecovery(): LeaseRecoverySettings {
    const { min, default: firstDefault, maxDefault } = LEASE_RECOVERY_SECONDS;
    const stored = Number(this.read(LEASE_RECOVERY_SECONDS_KEY) ?? Number.NaN);
    const firstSeconds = isWholeSeconds(stored, min) ? stored : firstDefault;
    const storedMax = Number(this.read(LEASE_RECOVERY_MAX_KEY) ?? Number.NaN);
    const maxSeconds = isWholeSeconds(storedMax, firstSeconds) ? storedMax : Math.max(maxDefault, firstSeconds);
    return {
      enabled: this.read(LEASE_RECOVERY_KEY) !== "false",
      firstSeconds,
      maxSeconds,
      atLaunch: this.read(LEASE_LAUNCH_RECOVERY_KEY) !== "false",
    };
  }

  get(): StoredSettings {
    const mcpEnabled = this.read(MCP_ENABLED_KEY);
    const mcpAddress = this.read(MCP_ADDRESS_KEY);
    return {
      engineVersion: this.defaults.engineVersion,
      freshnessWindowDays: this.freshnessWindowDays(),
      mcpEnabled: this.config.mcp.enabled ?? mcpEnabled === "true",
      mcpListenAddress: mcpAddress ?? `${this.config.mcp.host}:${this.config.mcp.port}`,
      torSocksEndpoint: this.torSocksEndpoint(),
      autostart: this.read(AUTOSTART_KEY) === "true",
      trashRetentionDays: this.trashRetentionDays(),
      warmupConcurrency: this.warmupConcurrency(),
      bulkLaunchConcurrency: this.bulkLaunchConcurrency(),
      agentDisplay: this.agentDisplay(),
      windowMode: this.windowMode(),
      profileBarDock: this.profileBarDock(),
      newProfileDevice: this.newProfileDevice(),
      ...this.leaseRecoveryFields(),
      dataDir: this.config.dataRoot,
      deviceDbPath: this.config.deviceDbPath,
      ...this.backupSettings(),
    };
  }

  private leaseRecoveryFields(): Pick<
    StoredSettings,
    "leaseRecovery" | "leaseRecoverySeconds" | "leaseRecoveryMaxSeconds" | "leaseLaunchRecovery"
  > {
    const recovery = this.leaseRecovery();
    return {
      leaseRecovery: recovery.enabled,
      leaseRecoverySeconds: recovery.firstSeconds,
      leaseRecoveryMaxSeconds: recovery.maxSeconds,
      leaseLaunchRecovery: recovery.atLaunch,
    };
  }

  private torSocksEndpoint(): string {
    return this.config.torSocksEndpoint ?? this.read(TOR_SOCKS_KEY) ?? "";
  }

  // The endpoint a TOR launch routes over, undefined when none is set.
  torEndpoint(): TorEndpoint | undefined {
    const value = this.torSocksEndpoint();
    return value === "" ? undefined : (parseTorEndpoint(value) ?? undefined);
  }

  private checkTorPatch(value: unknown): void {
    if (value === undefined) return;
    if (typeof value !== "string" || (value !== "" && !parseTorEndpoint(value))) {
      throw invalidSetting(`torSocksEndpoint ${JSON.stringify(value)} is not host:port; send 127.0.0.1:9050, or "" for none`);
    }
    const override = this.config.torSocksEndpoint;
    if (override !== undefined && value !== override) {
      throw invalidSetting(
        `ANTIDETECT_TOR_SOCKS=${override} in the core environment sets the TOR SOCKS endpoint; remove it from the core service to use this field`,
      );
    }
  }

  syncSetupJson(): string | null {
    return this.read(SYNC_SETUP_KEY);
  }

  saveSyncSetupJson(json: string): void {
    this.write(SYNC_SETUP_KEY, json);
  }

  private checkMcpOverride(wanted: boolean | undefined): void {
    const override = this.config.mcp.enabled;
    if (wanted === undefined || override === undefined || wanted === override) return;
    throw invalidSetting(
      `ANTIDETECT_MCP_ENABLED=${String(override)} in the core environment sets the MCP server; remove it from the core service to use this switch`,
    );
  }

  update(patch: Partial<StoredSettings>): StoredSettings {
    const retention = patch.trashRetentionDays;
    if (retention !== undefined) checkTrashRetention(retention);
    checkBackupPatch(patch);
    checkAgentDisplay(patch.agentDisplay);
    checkLeaseRecoveryPatch(patch, this.leaseRecovery());
    this.checkMcpOverride(patch.mcpEnabled);
    this.checkTorPatch(patch.torSocksEndpoint);
    if (patch.warmupConcurrency !== undefined && !isWarmupConcurrency(patch.warmupConcurrency)) {
      const { min, max } = WARMUP_CONCURRENCY_RANGE;
      throw unprocessable(`warmupConcurrency must be a whole number from ${min} to ${max}`, {
        code: "invalid_setting",
        fields: { setting: "warmupConcurrency" },
      });
    }
    if (patch.bulkLaunchConcurrency !== undefined && !validBulkLaunch(patch.bulkLaunchConcurrency)) {
      throw unprocessable(
        `bulkLaunchConcurrency ${JSON.stringify(patch.bulkLaunchConcurrency)} is not a whole number from ${BULK_LAUNCH_CONCURRENCY.min} to ${BULK_LAUNCH_CONCURRENCY.max}`,
        { code: "invalid_setting", fields: { setting: "bulkLaunchConcurrency" } },
      );
    }
    if (patch.windowMode !== undefined && !isWindowMode(patch.windowMode)) {
      throw unprocessable(`windowMode ${JSON.stringify(patch.windowMode)} is not "separate" or "one-window"`, {
        code: "invalid_setting",
        fields: { setting: "windowMode" },
      });
    }
    if (patch.profileBarDock !== undefined && !isProfileBarDock(patch.profileBarDock)) {
      throw unprocessable(`profileBarDock ${JSON.stringify(patch.profileBarDock)} is not one of ${PROFILE_BAR_DOCKS.join(", ")}`, {
        code: "invalid_setting",
        fields: { setting: "profileBarDock" },
      });
    }
    if (patch.newProfileDevice !== undefined && !isNewProfileDevice(patch.newProfileDevice)) {
      throw unprocessable(`newProfileDevice ${JSON.stringify(patch.newProfileDevice)} is not one of ${NEW_PROFILE_DEVICES.join(", ")}`, {
        code: "invalid_input",
        fields: { setting: "newProfileDevice" },
      });
    }
    if (patch.freshnessWindowDays !== undefined) this.write(FRESHNESS_KEY, String(patch.freshnessWindowDays));
    if (patch.mcpEnabled !== undefined) this.write(MCP_ENABLED_KEY, patch.mcpEnabled ? "true" : "false");
    if (patch.mcpListenAddress !== undefined) this.write(MCP_ADDRESS_KEY, patch.mcpListenAddress);
    if (patch.autostart !== undefined) this.write(AUTOSTART_KEY, patch.autostart ? "true" : "false");
    if (patch.torSocksEndpoint !== undefined) this.write(TOR_SOCKS_KEY, patch.torSocksEndpoint);
    if (retention !== undefined) this.write(TRASH_RETENTION_KEY, String(retention));
    if (patch.backupsEnabled !== undefined) this.write(BACKUPS_ENABLED_KEY, patch.backupsEnabled ? "true" : "false");
    if (patch.backupIntervalHours !== undefined) this.write(BACKUP_INTERVAL_KEY, String(patch.backupIntervalHours));
    if (patch.backupKeep !== undefined) this.write(BACKUP_KEEP_KEY, String(patch.backupKeep));
    if (patch.backupFolder !== undefined) this.write(BACKUP_FOLDER_KEY, patch.backupFolder);
    if (patch.exportFolder !== undefined) this.write(EXPORT_FOLDER_KEY, patch.exportFolder);
    if (patch.warmupConcurrency !== undefined) this.write(WARMUP_CONCURRENCY_KEY, String(patch.warmupConcurrency));
    if (patch.bulkLaunchConcurrency !== undefined) this.write(BULK_LAUNCH_KEY, String(patch.bulkLaunchConcurrency));
    if (patch.agentDisplay !== undefined) this.write(AGENT_DISPLAY_KEY, patch.agentDisplay);
    if (patch.windowMode !== undefined) this.write(WINDOW_MODE_KEY, patch.windowMode);
    if (patch.profileBarDock !== undefined) this.write(PROFILE_BAR_DOCK_KEY, patch.profileBarDock);
    if (patch.newProfileDevice !== undefined) this.write(NEW_PROFILE_DEVICE_KEY, patch.newProfileDevice);
    if (patch.leaseRecovery !== undefined) this.write(LEASE_RECOVERY_KEY, patch.leaseRecovery ? "true" : "false");
    if (patch.leaseRecoverySeconds !== undefined) this.write(LEASE_RECOVERY_SECONDS_KEY, String(patch.leaseRecoverySeconds));
    if (patch.leaseRecoveryMaxSeconds !== undefined) this.write(LEASE_RECOVERY_MAX_KEY, String(patch.leaseRecoveryMaxSeconds));
    if (patch.leaseLaunchRecovery !== undefined) this.write(LEASE_LAUNCH_RECOVERY_KEY, patch.leaseLaunchRecovery ? "true" : "false");
    return this.get();
  }
}
