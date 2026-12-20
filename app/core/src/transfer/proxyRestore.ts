// The proxy side of a restore (profile-backup-transfer spec 2.11, D10). The row
// comes back with a new id. A user script with the same id and source is reused,
// another source becomes a new script, and a built-in matches by id. An added
// provider account the target lacks gets its row and its lease settings (proxy screen
// accounts 2.4). A named secret is written only when the target has no value; no lease
// travels, and the address hold of each lease slot does.

import { randomUUID } from "node:crypto";
import type { Db } from "@antidetect/profiles";
import { DEFAULT_ACCOUNT_SLUG, type KeychainStore } from "@antidetect/proxy";
import { newProxyId, newProxyScriptId } from "../ids.ts";
import type { ArchivedProxy, ArchivedProxyAccount, ArchiveManifest, ArchiveSecrets } from "./archiveManifest.ts";
import { booleanColumn } from "../proxyAccounts.ts";

export interface RestoredProxyRow {
  proxyId: string;
  // A script this restore inserted, so a rollback can remove it.
  createdScriptId: string | null;
  // A provider account this restore inserted, for the same rollback.
  createdAccountId: string | null;
}

export interface WrittenSecrets {
  written: string[];
  kept: string[];
  undo(): Promise<void>;
}

export function passwordKey(proxyId: string): string {
  return `proxy/${proxyId}/password`;
}

function secretKey(name: string): string {
  return `proxy-secret/${name}`;
}

// The script id the restored row points at, inserting a script when needed.
function restoreScript(db: Db, proxy: ArchivedProxy, restored: Map<string, string>): { scriptId: string | null; created: string | null } {
  const script = proxy.script;
  if (!script || script.builtin) return { scriptId: script?.id ?? null, created: null };
  const known = restored.get(script.id);
  if (known !== undefined) return { scriptId: known, created: null };
  const target = db.prepare("SELECT source FROM proxy_scripts WHERE id = ?").get(script.id) as { source: string } | undefined;
  if (target?.source === script.source) return { scriptId: script.id, created: null };
  const id = target ? newProxyScriptId() : script.id;
  const name = target ? `${script.name} (restored)` : script.name;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO proxy_scripts (id, name, source, meta_json, created_at, updated_at, builtin, version)
     VALUES (?, ?, ?, ?, ?, ?, 0, NULL)`,
  ).run(id, name, script.source, script.metaJson, now, now);
  restored.set(script.id, id);
  return { scriptId: id, created: id };
}

// A target that holds the slug keeps its own row, label and settings. The Default account has no
// row, so only its settings come back, and only when the target has none.
function restoreAccount(db: Db, proxy: ArchivedProxy): string | null {
  const account = proxy.account;
  if (proxy.source !== "provider" || !account) return null;
  if (account.slug === DEFAULT_ACCOUNT_SLUG) {
    writeAccountSettings(db, "INSERT OR IGNORE", account);
    return null;
  }
  const found = db.prepare("SELECT 1 FROM proxy_accounts WHERE provider = ? AND slug = ?").get(account.provider, account.slug);
  if (found) return null;
  const id = `account-${randomUUID()}`;
  db.prepare("INSERT INTO proxy_accounts (id, provider, slug, label, created_at) VALUES (?, ?, ?, ?, ?)").run(
    id,
    account.provider,
    account.slug,
    account.label,
    new Date().toISOString(),
  );
  writeAccountSettings(db, "INSERT OR REPLACE", account);
  return id;
}

function writeAccountSettings(db: Db, verb: "INSERT OR IGNORE" | "INSERT OR REPLACE", account: ArchivedProxyAccount): void {
  const settings = account.settings;
  if (!settings) return;
  db.prepare(
    `${verb} INTO proxy_account_settings (provider, slug, assignment, max_per_address, on_fault, launch_recovery) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    account.provider,
    account.slug,
    settings.assignment,
    settings.maxProfilesPerAddress,
    settings.onFault,
    booleanColumn(settings.launchRecovery ?? null),
  );
}

// The holds of the profile proxy and of each rule, only for a restore that keeps the archived
// profile id: a copy is another profile, and the original holds the address. Runs after the
// rules are written. A hold over the cap of a unique account resolves at launch.
export function insertRestoredHolds(db: Db, profileId: string, manifest: Pick<ArchiveManifest, "profile" | "proxy" | "proxyRules">): void {
  if (manifest.profile.id !== profileId) return;
  const slots = [
    { ruleId: "", hold: manifest.proxy?.hold },
    ...(manifest.proxyRules ?? []).map((rule) => ({ ruleId: rule.id, hold: rule.proxy.hold })),
  ];
  const insert = db.prepare(
    "INSERT OR REPLACE INTO proxy_address_holds (profile_id, rule_id, host, port, claimed_at) VALUES (?, ?, ?, ?, ?)",
  );
  for (const { ruleId, hold } of slots) {
    if (hold) insert.run(profileId, ruleId, hold.host, hold.port, hold.claimedAt);
  }
}

// The settings row of each account a restore inserted goes with the row on a rollback.
export function deleteRestoredAccount(db: Db, accountId: string): void {
  db.prepare(
    "DELETE FROM proxy_account_settings WHERE EXISTS (SELECT 1 FROM proxy_accounts a WHERE a.id = ? AND a.provider = proxy_account_settings.provider AND a.slug = proxy_account_settings.slug)",
  ).run(accountId);
  db.prepare("DELETE FROM proxy_accounts WHERE id = ?").run(accountId);
}

function withScriptId(sourceJson: string | null, scriptId: string | null): string | null {
  if (sourceJson === null || scriptId === null) return sourceJson;
  const config = JSON.parse(sourceJson) as Record<string, unknown>;
  return JSON.stringify({ ...config, scriptId });
}

// Runs inside the restore transaction, so it only touches the database. restoredScripts holds
// the scripts that this restore inserted, by archived id.
export function insertRestoredProxy(
  db: Db,
  proxy: ArchivedProxy,
  secrets: ArchiveSecrets | null,
  restoredScripts: Map<string, string> = new Map(),
): RestoredProxyRow {
  const { scriptId, created } = proxy.source === "script" ? restoreScript(db, proxy, restoredScripts) : { scriptId: null, created: null };
  const createdAccountId = restoreAccount(db, proxy);
  const proxyId = newProxyId();
  const hasPassword = proxy.source === "static" && typeof secrets?.proxyPassword === "string" && secrets.proxyPassword.length > 0;
  const config = proxy.sourceJson === null ? null : (JSON.parse(proxy.sourceJson) as { provider?: string });
  db.prepare(
    `INSERT INTO proxies (id, type, host, port, username, credential_ref, provider, created_at, source, source_json)
     VALUES (@id, @type, @host, @port, @username, @credential_ref, @provider, @created_at, @source, @source_json)`,
  ).run({
    id: proxyId,
    type: proxy.type,
    host: proxy.host,
    port: proxy.port,
    username: proxy.username,
    credential_ref: hasPassword ? passwordKey(proxyId) : null,
    provider: config?.provider ?? null,
    created_at: new Date().toISOString(),
    source: proxy.source,
    source_json: withScriptId(proxy.sourceJson, scriptId),
  });
  return { proxyId, createdScriptId: created, createdAccountId };
}

export async function writeProxySecrets(
  keychain: KeychainStore,
  proxyId: string | null,
  secrets: ArchiveSecrets | null,
): Promise<WrittenSecrets> {
  const writtenKeys: string[] = [];
  const result: WrittenSecrets = {
    written: [],
    kept: [],
    async undo() {
      for (const key of writtenKeys) await keychain.remove(key);
    },
  };
  if (!secrets) return result;
  try {
    if (proxyId !== null && secrets.proxyPassword) {
      await keychain.set(passwordKey(proxyId), secrets.proxyPassword);
      writtenKeys.push(passwordKey(proxyId));
    }
    for (const [name, value] of Object.entries(secrets.named)) {
      const current = await keychain.get(secretKey(name));
      if (current !== null && current.length > 0) {
        result.kept.push(name);
        continue;
      }
      await keychain.set(secretKey(name), value);
      writtenKeys.push(secretKey(name));
      result.written.push(name);
    }
  } catch (error) {
    await result.undo();
    throw error;
  }
  return result;
}

export function proxySummary(proxy: ArchivedProxy): string {
  if (proxy.source === "static") return `${proxy.type} ${proxy.host}:${proxy.port}`;
  const config = proxy.sourceJson === null ? {} : (JSON.parse(proxy.sourceJson) as { provider?: string; country?: string });
  if (proxy.source === "provider") return [config.provider ?? "provider", config.country].filter(Boolean).join(" ");
  const builtin = proxy.script?.builtin ? " (built-in)" : "";
  return [`script ${proxy.script?.name ?? "unknown"}${builtin}`, config.country].filter(Boolean).join(" ");
}
