// The core service configuration (spec sections 2.6, 3.1). It names the two
// SQLite files, the data directory that holds every profile's user-data-dir, the
// HTTP listen address the UI reaches, the MCP listen state and the engine store.

import { join } from "node:path";
import { fontStoreDir } from "./fontStore.ts";
import { parseTorEndpoint } from "./torEndpoint.ts";

export interface McpConfig {
  // ANTIDETECT_MCP_ENABLED. Set, it overrides the Settings switch; unset, the
  // switch decides, and it is off by default (app spec R32).
  enabled?: boolean;
  host: string;
  port: number;
}

export interface CoreConfig {
  appDbPath: string;
  deviceDbPath: string;
  dataRoot: string;
  // The operator font store (hardware-leaks spec D5): ANTIDETECT_FONT_STORE, or
  // <dataRoot>/fonts.
  fontStoreDir: string;
  host: string;
  port: number;
  mcp: McpConfig;
  // The engine store (engine-version-updates 2.7): ANTIDETECT_ENGINE_DIR, or
  // <dataRoot>/engines.
  engineDir: string;
  // One more engine beside the store (ANTIDETECT_ENGINE_PATH). With neither, the
  // reference fake engine (engine/fake-engine) runs.
  enginePath?: string;
  // Extra real-engine arguments for this host (ANTIDETECT_ENGINE_ARGS), such as
  // --no-sandbox where the kernel blocks the Chromium sandbox.
  engineArgs: string[];
  // The built UI (app/ui/dist) the core serves at its root (ANTIDETECT_UI_DIR).
  // Unset serves only /api, as for the vite dev server.
  uiDir?: string;
  // The IP-echo and IP-to-geo services the proxy check reads through the proxy
  // (spec section 2.5). They default to DEFAULT_EXIT_IP_URL and DEFAULT_GEO_URL;
  // an empty string turns the live check off.
  exitIpEchoUrl: string;
  geoBaseUrl: string;
  // ANTIDETECT_TOR_SOCKS, the local TOR SOCKS endpoint as "host:port" (spec
  // section 2.5, option 3). Set, it overrides the Settings field. This app does
  // not run a TOR daemon.
  torSocksEndpoint?: string;
}

// The settings the UI reads and writes (app/ui/src/api/types.ts AppSettings).
// The engine versions come from the engine store.
export interface SettingsDefaults {
  engineVersion: string;
  freshnessWindowDays: number;
  // Days a trashed profile stays before the purge pass deletes it, 0 for never
  // (organisation spec D7).
  trashRetentionDays: number;
  // Warm-up sessions one core runs at once (profile-warmup spec 2.3).
  warmupConcurrency: number;
}

export const DEFAULT_HTTP_PORT = 4765;

// ipinfo.io answers without an API key. /json returns the caller's ip; /<ip>
// returns its country (ISO code) and IANA timezone. Free tier: 50,000
// requests a month.
export const DEFAULT_EXIT_IP_URL = "https://ipinfo.io/json";
export const DEFAULT_GEO_URL = "https://ipinfo.io";

// Scheduled backups (profile-backup-transfer spec 2.14): off (Q1), every 24
// hours, the newest 7 per profile, into <dataRoot>/backups.
export const BACKUP_INTERVALS_HOURS = [6, 12, 24, 168] as const;
export const DEFAULT_BACKUP_INTERVAL_HOURS = 24;
export const DEFAULT_BACKUP_KEEP = 7;
export const MAX_BACKUP_KEEP = 50;

export function defaultBackupFolder(dataRoot: string): string {
  return join(dataRoot, "backups");
}

export const settingsDefaults: SettingsDefaults = {
  engineVersion: "0.0.0",
  freshnessWindowDays: 90,
  trashRetentionDays: 30,
  warmupConcurrency: 2,
};

export interface CoreConfigInput {
  dataDir: string;
  deviceDbPath?: string;
  fontStoreDir?: string;
  host?: string;
  port?: number;
  mcp?: Partial<McpConfig>;
  engineDir?: string;
  enginePath?: string;
  engineArgs?: string[];
  uiDir?: string;
  exitIpEchoUrl?: string;
  geoBaseUrl?: string;
  torSocksEndpoint?: string;
}

export function mcpEnabledFromEnv(value: string | undefined): boolean | undefined {
  if (value === undefined || value === "") return undefined;
  if (value === "true" || value === "false") return value === "true";
  throw new Error(`ANTIDETECT_MCP_ENABLED is ${JSON.stringify(value)}; set true, false, or leave it unset so Settings decide`);
}

function torSocksFromEnv(value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (parseTorEndpoint(value)) return value;
  throw new Error(`ANTIDETECT_TOR_SOCKS ${JSON.stringify(value)} is not host:port; set it as 127.0.0.1:9050, or leave it unset`);
}

// Fill a full config from the data directory. The app database and the default
// device database live under it; the shell passes the OS application data dir.
export function resolveConfig(input: CoreConfigInput): CoreConfig {
  const dataRoot = input.dataDir;
  return {
    appDbPath: join(dataRoot, "app.db"),
    deviceDbPath: input.deviceDbPath ?? join(dataRoot, "devices.db"),
    dataRoot,
    fontStoreDir: input.fontStoreDir || fontStoreDir(dataRoot),
    host: input.host ?? "127.0.0.1",
    port: input.port ?? DEFAULT_HTTP_PORT,
    mcp: {
      enabled: input.mcp?.enabled,
      host: input.mcp?.host ?? "127.0.0.1",
      port: input.mcp?.port ?? 8787,
    },
    engineDir: input.engineDir || join(dataRoot, "engines"),
    enginePath: input.enginePath,
    engineArgs: input.engineArgs ?? [],
    uiDir: input.uiDir,
    exitIpEchoUrl: input.exitIpEchoUrl ?? DEFAULT_EXIT_IP_URL,
    geoBaseUrl: input.geoBaseUrl ?? DEFAULT_GEO_URL,
    torSocksEndpoint: torSocksFromEnv(input.torSocksEndpoint),
  };
}
