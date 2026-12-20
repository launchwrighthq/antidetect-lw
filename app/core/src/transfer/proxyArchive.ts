// The proxy and the secrets an archive carries (profile-backup-transfer spec
// 2.11, D10). The row and its password travel. The named secrets that the
// provider account or the script reads, and the account row, travel only with
// Include proxy secrets on.
// A lease and its password never travel.

import type { Db } from "@antidetect/profiles";
import { accountSecretNames, DEFAULT_ACCOUNT_SLUG, DEFAULT_PROVIDER_ACCOUNT, type KeychainStore, type ParsedScript } from "@antidetect/proxy";
import { isAccountProvider } from "../proxyAccounts.ts";
import type {
  ArchivedAccountSettings,
  ArchivedAddressHold,
  ArchivedProxy,
  ArchivedProxyAccount,
  ArchivedProxyScript,
  ArchiveSecrets,
} from "./archiveManifest.ts";

interface ProxyColumns {
  type: string;
  host: string;
  port: number;
  username: string | null;
  source: ArchivedProxy["source"];
  source_json: string | null;
}

interface ScriptColumns {
  id: string;
  name: string;
  source: string;
  meta_json: string;
  builtin: number;
  version: number | null;
}

export interface ProxyArchive {
  proxy: ArchivedProxy | null;
  // Null when Include proxy secrets is off.
  secrets: ArchiveSecrets | null;
  // The names in secrets.named, for the preview (spec 2.11).
  secretNames: string[];
}

interface SourceFields {
  provider?: string;
  account?: string;
  scriptId?: string;
}

function readSourceJson(json: string | null): SourceFields {
  if (json === null) return {};
  const value = JSON.parse(json) as unknown;
  return typeof value === "object" && value !== null ? (value as SourceFields) : {};
}

// The keychain names the provider source reads: those of its account (spec D2).
function providerSecretNames(config: SourceFields): string[] {
  return isAccountProvider(config.provider) ? accountSecretNames(config.provider, config.account ?? DEFAULT_ACCOUNT_SLUG) : [];
}

// The account row of an added account, or the Default account when it has a settings row. A
// source that names a missing row carries none.
function archivedAccount(db: Db, config: SourceFields): ArchivedProxyAccount | null {
  if (!isAccountProvider(config.provider)) return null;
  const slug = config.account ?? DEFAULT_ACCOUNT_SLUG;
  const row =
    slug === DEFAULT_ACCOUNT_SLUG
      ? { slug, label: DEFAULT_PROVIDER_ACCOUNT.label }
      : (db.prepare("SELECT slug, label FROM proxy_accounts WHERE provider = ? AND slug = ?").get(config.provider, slug) as
          | { slug: string; label: string }
          | undefined);
  if (!row) return null;
  const settings = db
    .prepare("SELECT assignment, max_per_address, on_fault, launch_recovery FROM proxy_account_settings WHERE provider = ? AND slug = ?")
    .get(config.provider, row.slug) as
    | { assignment: ArchivedAccountSettings["assignment"]; max_per_address: number; on_fault: ArchivedAccountSettings["onFault"]; launch_recovery: number | null }
    | undefined;
  if (!settings && slug === DEFAULT_ACCOUNT_SLUG) return null;
  const account: ArchivedProxyAccount = { provider: config.provider, slug: row.slug, label: row.label };
  if (settings) {
    account.settings = {
      assignment: settings.assignment,
      maxProfilesPerAddress: settings.max_per_address,
      onFault: settings.on_fault,
      launchRecovery: settings.launch_recovery === null ? null : settings.launch_recovery === 1,
    };
  }
  return account;
}

// The address hold of one lease slot. ruleId is "" for the profile proxy.
export function archivedHold(db: Db, profileId: string, ruleId: string): ArchivedAddressHold | null {
  const row = db
    .prepare("SELECT host, port, claimed_at FROM proxy_address_holds WHERE profile_id = ? AND rule_id = ?")
    .get(profileId, ruleId) as { host: string; port: number; claimed_at: string } | undefined;
  return row ? { host: row.host, port: row.port, claimedAt: row.claimed_at } : null;
}

function scriptSecretNames(row: ScriptColumns): string[] {
  const parsed = JSON.parse(row.meta_json) as ParsedScript;
  return parsed.meta?.secrets ?? [];
}

function archivedScript(row: ScriptColumns): ArchivedProxyScript {
  const builtin = row.builtin === 1;
  return {
    id: row.id,
    name: row.name,
    source: builtin ? "" : row.source,
    metaJson: builtin ? "" : row.meta_json,
    builtin,
    version: row.version,
  };
}

export async function buildProxyArchive(
  db: Db,
  keychain: KeychainStore,
  proxyId: string | undefined,
  includeSecrets: boolean,
): Promise<ProxyArchive> {
  if (!proxyId) return { proxy: null, secrets: null, secretNames: [] };
  const row = db
    .prepare("SELECT type, host, port, username, source, source_json FROM proxies WHERE id = ?")
    .get(proxyId) as ProxyColumns | undefined;
  if (!row) return { proxy: null, secrets: null, secretNames: [] };

  const config = readSourceJson(row.source_json);
  const script =
    row.source === "script" && config.scriptId
      ? ((db.prepare("SELECT id, name, source, meta_json, builtin, version FROM proxy_scripts WHERE id = ?").get(config.scriptId) as
          | ScriptColumns
          | undefined) ?? null)
      : null;
  const names = row.source === "provider" ? providerSecretNames(config) : script ? scriptSecretNames(script) : [];
  // The account row travels with its secrets only, so a team archive keeps its shape.
  const account = includeSecrets && row.source === "provider" ? archivedAccount(db, config) : null;

  const password = row.source === "static" ? await keychain.get(`proxy/${proxyId}/password`) : null;
  const proxy: ArchivedProxy = {
    type: row.type,
    host: row.host,
    port: row.port,
    username: row.username,
    source: row.source,
    sourceJson: row.source_json,
    hasPassword: password !== null && password.length > 0,
    script: script ? archivedScript(script) : null,
    ...(account ? { account } : {}),
  };
  if (!includeSecrets) return { proxy, secrets: null, secretNames: [] };

  const secrets: ArchiveSecrets = { named: {} };
  if (proxy.hasPassword) secrets.proxyPassword = password!;
  for (const name of names) {
    const value = await keychain.get(`proxy-secret/${name}`);
    if (value !== null && value.length > 0) secrets.named[name] = value;
  }
  return { proxy, secrets, secretNames: Object.keys(secrets.named) };
}
