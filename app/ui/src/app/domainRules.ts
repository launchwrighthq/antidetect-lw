// The domain proxies of the profile editor (tab-and-domain-proxy spec 2.10). The editor draft holds
// the added, changed and removed rules, and Save sends the whole list after the profile. A refusal
// changes no rule and leaves the draft as it is.

import { normalizeRuleDomain, PROXY_RULE_DOMAINS_MAX } from "@antidetect/contracts";
import type { CoreClient } from "../api/client.ts";
import type { DomainRuleEntry, ProxyCheckResult, ProxyRuleDto, SetDomainProxyResult } from "../api/types.ts";
import { choiceForSave, type ProxyChoice } from "./proxyRuleDraft.ts";

export interface DomainRuleEdit {
  // The id of the saved rule, or a local id for a new one.
  id: string;
  isNew: boolean;
  domains: string[];
  // null keeps the saved proxy with its login.
  choice: ProxyChoice | null;
  // The last check in the dialog.
  check: ProxyCheckResult | null;
}

export interface DomainRulesDraft {
  edits: DomainRuleEdit[];
  // The ids of saved rules.
  removed: string[];
}

export interface DomainRuleRow {
  id: string;
  domains: string[];
  saved: ProxyRuleDto | null;
  edit: DomainRuleEdit | null;
}

export const NO_DOMAIN_EDITS: DomainRulesDraft = { edits: [], removed: [] };

const NEW_ID = "new-";

// The saved rules with the draft on top, then the new rules.
export function domainRuleRows(saved: readonly ProxyRuleDto[], draft: DomainRulesDraft): DomainRuleRow[] {
  const editOf = new Map(draft.edits.map((edit) => [edit.id, edit]));
  const savedIds = new Set(saved.map((rule) => rule.id));
  const rows: DomainRuleRow[] = saved
    .filter((rule) => !draft.removed.includes(rule.id))
    .map((rule) => {
      const edit = editOf.get(rule.id) ?? null;
      return { id: rule.id, domains: edit?.domains ?? rule.domains, saved: rule, edit };
    });
  const others = draft.edits.filter((edit) => !savedIds.has(edit.id));
  return [...rows, ...others.map((edit) => ({ id: edit.id, domains: edit.domains, saved: null, edit }))];
}

export function newRuleId(draft: DomainRulesDraft): string {
  const used = draft.edits.filter((edit) => edit.id.startsWith(NEW_ID)).map((edit) => Number(edit.id.slice(NEW_ID.length)));
  return `${NEW_ID}${Math.max(0, ...used) + 1}`;
}

// An edit that brings a saved rule back to what it was leaves the draft.
export function putEdit(draft: DomainRulesDraft, edit: DomainRuleEdit, saved: ProxyRuleDto | null): DomainRulesDraft {
  if (saved !== null && edit.choice === null && saved.domains.join("\n") === edit.domains.join("\n")) {
    return { ...draft, edits: draft.edits.filter((entry) => entry.id !== edit.id) };
  }
  const known = draft.edits.some((entry) => entry.id === edit.id);
  return { ...draft, edits: known ? draft.edits.map((entry) => (entry.id === edit.id ? edit : entry)) : [...draft.edits, edit] };
}

export function removeRule(draft: DomainRulesDraft, row: DomainRuleRow): DomainRulesDraft {
  return {
    edits: draft.edits.filter((edit) => edit.id !== row.id),
    removed: row.edit?.isNew === true ? draft.removed : [...draft.removed, row.id],
  };
}

export type ParsedDomains = { ok: true; domains: string[] } | { ok: false; error: string };

// One domain per line. A comma or a space also separates two, as in a pasted list.
export function parseDomains(text: string, taken: ReadonlySet<string>): ParsedDomains {
  const domains: string[] = [];
  for (const part of text.split(/[\s,]+/).filter((entry) => entry.length > 0)) {
    const parsed = normalizeRuleDomain(part);
    if (!parsed.ok) return parsed;
    if (taken.has(parsed.domain)) return { ok: false, error: `${parsed.domain} is in another rule of this profile.` };
    if (!domains.includes(parsed.domain)) domains.push(parsed.domain);
  }
  if (domains.length === 0) return { ok: false, error: "Enter at least one domain, such as example.com." };
  if (domains.length > PROXY_RULE_DOMAINS_MAX) return { ok: false, error: `A rule holds at most ${PROXY_RULE_DOMAINS_MAX} domains.` };
  return { ok: true, domains };
}

// The core takes the whole list or none of it, so a refusal leaves every domain on its old proxy.
// The list starts from a fresh read, because a rule that it leaves out goes away. The answer holds
// the results of the changed rules.
export async function saveDomainRules(client: CoreClient, profileId: string, draft: DomainRulesDraft): Promise<SetDomainProxyResult[]> {
  if (draft.edits.length === 0 && draft.removed.length === 0) return [];
  const { domainRules } = await client.listProxyRules(profileId);
  const rows = domainRuleRows(domainRules, draft);
  const { results } = await client.setDomainRules(profileId, rows.map(entryOf));
  return results.filter((_, index) => rows[index]!.edit !== null);
}

function entryOf({ id, domains, saved, edit }: DomainRuleRow): DomainRuleEntry {
  const proxy = edit?.choice ? { proxy: choiceForSave(edit.choice) } : {};
  if (saved !== null) return { id, domains, ...proxy };
  if (!edit?.choice) throw new Error(`The rule of ${domains.join(", ")} no longer exists. Edit it and set a proxy, or remove it.`);
  return { domains, ...proxy };
}
