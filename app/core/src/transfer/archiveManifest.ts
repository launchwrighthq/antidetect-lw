// The manifest.json and secrets.json entries of archive format 2
// (profile-backup-transfer spec 2.2, 2.7, 2.11). The export writes them and the
// restore reads them.

import type { DeviceConfig, ProfileOptions, ProxyRuleKind } from "@antidetect/contracts";
import type { BrowserProfile } from "@antidetect/profiles";
import type { DeviceRow } from "../deviceDb.ts";
import type { ExtensionSource, ProfileExtensionState } from "../extensionStore.ts";

export const ARCHIVE_FORMAT_VERSION = 2;

// config is the one the source resolved, before the seeds and the Advanced
// overrides apply.
export interface ArchivedDevice {
  id: string;
  label: string;
  os: string;
  chromeVersion: string;
  row: Omit<DeviceRow, "config"> | null;
  config: DeviceConfig;
}

// A built-in script carries its id and version only, with an empty source.
export interface ArchivedProxyScript {
  id: string;
  name: string;
  source: string;
  metaJson: string;
  builtin: boolean;
  version: number | null;
}

export interface ArchivedProxy {
  type: string;
  host: string;
  port: number;
  username: string | null;
  source: "static" | "provider" | "script";
  sourceJson: string | null;
  hasPassword: boolean;
  script: ArchivedProxyScript | null;
  // The added provider account the source names (proxy screen accounts 2.4). Absent
  // in an older archive, for the Default account and with Include proxy secrets off.
  account?: ArchivedProxyAccount;
  // The address the lease slot of this proxy holds. Absent with no hold, in an older
  // archive and with Include proxy secrets off.
  hold?: ArchivedAddressHold;
}

export interface ArchivedProxyAccount {
  provider: "iproyal" | "webshare";
  slug: string;
  label: string;
  // The lease settings row of the account. Absent with no row and in an older archive.
  settings?: ArchivedAccountSettings;
}

// onFault null reads the default of the assignment, as in proxy_account_settings.
export interface ArchivedAccountSettings {
  assignment: "random" | "unique";
  maxProfilesPerAddress: number;
  onFault: "same" | "next" | null;
  // null inherits the core setting. Absent in an older archive, which reads null.
  launchRecovery?: boolean | null;
}

export interface ArchivedAddressHold {
  host: string;
  port: number;
  claimedAt: string;
}

// named maps a secret name to its value. It never holds a lease password.
export interface ArchiveSecrets {
  proxyPassword?: string;
  named: Record<string, string>;
  // The password of each manual proxy of a rule, by rule id.
  rulePasswords?: Record<string, string>;
}

// One domain or tab rule (tab-and-domain-proxy spec 2.8).
export interface ArchivedProxyRule {
  id: string;
  kind: ProxyRuleKind;
  domains: string[];
  proxy: ArchivedProxy;
}

export interface ArchivedSelfTest {
  id: string;
  runAt: string;
  site: string;
  verdict: string;
  trustScore: number | null;
  detailJson: string | null;
}

// One extension of the launch set (profile-extensions spec 2.11). Its version
// folder travels as the entries extensions/<id>/<version>/.
export interface ArchivedExtension {
  id: string;
  name: string;
  version: string;
  source: ExtensionSource;
  origin: "group" | "profile";
}

// profileRows are the profile's own on and off rows.
export interface ArchivedExtensions {
  launchSet: ArchivedExtension[];
  profileRows: Array<{ extensionId: string; state: ProfileExtensionState }>;
}

// A tag or a status of the user. Ids differ per install, so the name is the key.
export interface ArchivedLabel {
  name: string;
  color: string;
}

export interface ArchiveManifest {
  formatVersion: typeof ARCHIVE_FORMAT_VERSION;
  appVersion: string;
  engineChromiumVersion: string;
  sourceOs: NodeJS.Platform;
  sourceInstallId: string;
  createdAt: string;
  keyKind: "passphrase" | "backup";
  profile: Omit<BrowserProfile, "userDataDir">;
  options: ProfileOptions;
  group: { name: string; color: string | null } | null;
  proxy: ArchivedProxy | null;
  // Absent in an archive written before proxy rules.
  proxyRules?: ArchivedProxyRule[];
  devices: { bound: ArchivedDevice; preset: ArchivedDevice | null };
  cookieCount: number;
  savedPasswordCount: number;
  totalFileSize: number;
  excludedRules: string[];
  secretNames: string[];
  selfTestResults: ArchivedSelfTest[];
  // Null in an archive written before extensions travelled.
  extensions: ArchivedExtensions | null;
  // True for a backup of a running profile (live-backup spec D7). Absent in an
  // archive written before live backups, which reads as false.
  live?: boolean;
  // Absent in an older archive, whose restore reads the names of profile.tags.
  tags?: ArchivedLabel[];
  // The status of the user that profile.status names. Absent for a seeded status
  // and in an older archive.
  statusLabel?: ArchivedLabel;
}
