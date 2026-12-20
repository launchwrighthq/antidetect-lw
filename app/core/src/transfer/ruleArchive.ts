// The proxy rules in an archive (tab-and-domain-proxy spec 2.8). Both kinds travel with their
// ids, because the session data of a tab names its rule. The secrets follow the switch of the
// profile proxy, and a lease never travels. A team archive has no secrets, and its record holds
// the domain rules only, so it carries the passwords of the tab proxies by tabPasswords.

import type { Db } from "@antidetect/profiles";
import type { KeychainStore } from "@antidetect/proxy";
import { LeaseStore } from "../leaseStore.ts";
import { ProxyRuleStore, type ProxyRuleRecord } from "../proxyRules/ruleStore.ts";
import { ProxyStore } from "../proxyStore.ts";
import type { ArchivedProxy, ArchivedProxyRule, ArchiveManifest, ArchiveSecrets } from "./archiveManifest.ts";
import { archivedHold, buildProxyArchive, type ProxyArchive } from "./proxyArchive.ts";
import { insertRestoredProxy, passwordKey } from "./proxyRestore.ts";

export interface RuleArchiveOptions {
  includeSecrets: boolean;
  tabPasswords: boolean;
}

// The archived proxy with the hold of its lease slot. The hold travels with the account row,
// under Include proxy secrets.
function withHold(db: Db, proxy: ArchivedProxy, profileId: string, ruleId: string, includeSecrets: boolean): ArchivedProxy {
  const hold = includeSecrets ? archivedHold(db, profileId, ruleId) : null;
  return hold ? { ...proxy, hold } : proxy;
}

// The profile proxy archive with the secrets of the rules added, and the rules.
export async function withRuleArchive(
  db: Db,
  keychain: KeychainStore,
  profileId: string,
  profileProxy: ProxyArchive,
  options: RuleArchiveOptions,
): Promise<{ proxy: ProxyArchive; rules: ArchivedProxyRule[] }> {
  const proxy = profileProxy.proxy ? { ...profileProxy, proxy: withHold(db, profileProxy.proxy, profileId, "", options.includeSecrets) } : profileProxy;
  const rules: ArchivedProxyRule[] = [];
  const named: Record<string, string> = { ...proxy.secrets?.named };
  const rulePasswords: Record<string, string> = {};
  for (const rule of new ProxyRuleStore(db).list(profileId)) {
    const part = await buildProxyArchive(db, keychain, rule.proxyId, options.includeSecrets);
    if (!part.proxy) throw new Error(`proxy rule ${rule.id} of profile ${profileId} names proxy ${rule.proxyId}, which has no row`);
    rules.push({ id: rule.id, kind: rule.kind, domains: rule.domains, proxy: withHold(db, part.proxy, profileId, rule.id, options.includeSecrets) });
    Object.assign(named, part.secrets?.named);
    if (part.proxy.hasPassword && (options.includeSecrets || (options.tabPasswords && rule.kind === "tab"))) {
      rulePasswords[rule.id] = (await keychain.get(passwordKey(rule.proxyId)))!;
    }
  }
  if (!options.includeSecrets && Object.keys(rulePasswords).length === 0) return { proxy, rules };
  const secrets: ArchiveSecrets = { ...proxy.secrets, named, ...(Object.keys(rulePasswords).length > 0 ? { rulePasswords } : {}) };
  return { proxy: { ...proxy, secrets, secretNames: Object.keys(named) }, rules };
}

export interface RestoredRules {
  proxies: Array<{ ruleId: string; proxyId: string }>;
  createdScriptIds: string[];
  createdAccountIds: string[];
}

// Runs inside the restore transaction, after the profile row exists. restoredScripts maps an
// archived script id to its id here, so two proxies with one script give one script.
export function insertRestoredRules(
  db: Db,
  profileId: string,
  rules: readonly ArchivedProxyRule[],
  secrets: ArchiveSecrets | null,
  restoredScripts: Map<string, string>,
): RestoredRules {
  const store = new ProxyRuleStore(db);
  const restored: RestoredRules = { proxies: [], createdScriptIds: [], createdAccountIds: [] };
  for (const rule of rules) {
    const password = secrets?.rulePasswords?.[rule.id];
    const row = insertRestoredProxy(db, rule.proxy, { named: {}, ...(password ? { proxyPassword: password } : {}) }, restoredScripts);
    store.save({ id: rule.id, profileId, kind: rule.kind, proxyId: row.proxyId, domains: rule.domains });
    restored.proxies.push({ ruleId: rule.id, proxyId: row.proxyId });
    if (row.createdScriptId) restored.createdScriptIds.push(row.createdScriptId);
    if (row.createdAccountId) restored.createdAccountIds.push(row.createdAccountId);
  }
  return restored;
}

export async function writeRulePasswords(
  keychain: KeychainStore,
  proxies: RestoredRules["proxies"],
  secrets: ArchiveSecrets | null,
): Promise<void> {
  for (const { ruleId, proxyId } of proxies) {
    const password = secrets?.rulePasswords?.[ruleId];
    if (password) await keychain.set(passwordKey(proxyId), password);
  }
}

// The tab rules of a downloaded team revision replace the local ones: its session data names
// them. The domain rules come with the team record.
export async function replaceTabRules(
  db: Db,
  keychain: KeychainStore,
  profileId: string,
  manifest: Pick<ArchiveManifest, "proxyRules">,
  secrets: ArchiveSecrets | null,
): Promise<void> {
  if (manifest.proxyRules === undefined) return;
  const rules = manifest.proxyRules.filter((rule) => rule.kind === "tab");
  const old = new ProxyRuleStore(db).list(profileId, "tab");
  let restored: RestoredRules | undefined;
  db.transaction(() => {
    for (const rule of old) new ProxyRuleStore(db).remove(profileId, rule.id);
    restored = insertRestoredRules(db, profileId, rules, secrets, new Map());
  })();
  await writeRulePasswords(keychain, restored!.proxies, secrets);
  for (const rule of old) await removeRuleProxy(db, keychain, rule);
}

async function removeRuleProxy(db: Db, keychain: KeychainStore, rule: ProxyRuleRecord): Promise<void> {
  await new LeaseStore(db, keychain).clear(rule.profileId, true, rule.id);
  await new ProxyStore(db, keychain).removeUnshared(rule.proxyId, "");
}
