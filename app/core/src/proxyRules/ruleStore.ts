// The proxy_rules and proxy_rule_domains tables (tab-and-domain-proxy spec 2.8). A rule names
// its own proxies row, which ProxyStore owns. A rule id is unique per profile only.

import type { Db } from "@antidetect/profiles";
import type { ProxyRuleKind } from "@antidetect/contracts";

export interface ProxyRuleRecord {
  id: string;
  profileId: string;
  kind: ProxyRuleKind;
  proxyId: string;
  // Empty for a tab rule. In the order of the last save.
  domains: string[];
}

interface RuleRow {
  id: string;
  profile_id: string;
  kind: ProxyRuleKind;
  proxy_id: string;
}

const SELECT_RULES = "SELECT id, profile_id, kind, proxy_id FROM proxy_rules WHERE profile_id = ?";

export class ProxyRuleStore {
  constructor(private readonly db: Db) {}

  // Oldest first.
  list(profileId: string, kind?: ProxyRuleKind): ProxyRuleRecord[] {
    const rows = this.db.prepare(`${SELECT_RULES} ORDER BY created_at, rowid`).all(profileId) as RuleRow[];
    const domains = this.domainsByRule(profileId);
    return rows
      .filter((row) => kind === undefined || row.kind === kind)
      .map((row) => ({
        id: row.id,
        profileId: row.profile_id,
        kind: row.kind,
        proxyId: row.proxy_id,
        domains: domains.get(row.id) ?? [],
      }));
  }

  get(profileId: string, ruleId: string): ProxyRuleRecord | null {
    return this.list(profileId).find((rule) => rule.id === ruleId) ?? null;
  }

  // Inserts the rule, or replaces the proxy and the domains of the rule with this id. Runs in
  // one transaction, so a refused domain leaves the rule as it was.
  save(rule: ProxyRuleRecord): void {
    this.db.transaction(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO proxy_rules (id, profile_id, kind, proxy_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(profile_id, id) DO UPDATE SET proxy_id = excluded.proxy_id, updated_at = excluded.updated_at`,
        )
        .run(rule.id, rule.profileId, rule.kind, rule.proxyId, now, now);
      this.db.prepare("DELETE FROM proxy_rule_domains WHERE profile_id = ? AND rule_id = ?").run(rule.profileId, rule.id);
      const insert = this.db.prepare("INSERT INTO proxy_rule_domains (profile_id, domain, rule_id) VALUES (?, ?, ?)");
      for (const domain of rule.domains) insert.run(rule.profileId, domain, rule.id);
    })();
  }

  // The domains go with the rule (ON DELETE CASCADE). The proxies row stays for its owner to remove.
  remove(profileId: string, ruleId: string): void {
    this.db.prepare("DELETE FROM proxy_rules WHERE profile_id = ? AND id = ?").run(profileId, ruleId);
  }

  // Removes the rules of removed, then saves rules, all or nothing. Two rules can trade a
  // domain, so every old domain goes before a new one comes.
  replace(profileId: string, rules: readonly ProxyRuleRecord[], removed: readonly string[] = []): void {
    this.db.transaction(() => {
      for (const ruleId of removed) this.remove(profileId, ruleId);
      for (const rule of rules) this.save({ ...rule, domains: [] });
      for (const rule of rules) this.save(rule);
    })();
  }

  private domainsByRule(profileId: string): Map<string, string[]> {
    const rows = this.db
      .prepare("SELECT domain, rule_id FROM proxy_rule_domains WHERE profile_id = ? ORDER BY rowid")
      .all(profileId) as { domain: string; rule_id: string }[];
    const byRule = new Map<string, string[]>();
    for (const row of rows) byRule.set(row.rule_id, [...(byRule.get(row.rule_id) ?? []), row.domain]);
    return byRule;
  }
}
