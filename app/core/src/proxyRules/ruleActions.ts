// The proxy rule actions that the HTTP routes and the agent tools share (tab-and-domain-proxy
// spec 2.9). Each one checks the profile and the team role first. A domain rule is part of the
// team record, so its change is an edit of the profile. A tab proxy is a use of the profile.

import type { ProxyRuleDto, ProxyRulesDto, SetDomainProxyResult, TabId } from "@antidetect/contracts";
import type { ProxyRulePort } from "@antidetect/mcp";
import type { ProfileStore } from "@antidetect/profiles";
import { notFound, profileInTrash } from "../errors.ts";
import type { ProfileOptionsStore } from "../profileOptionsStore.ts";
import type { ProxyStore } from "../proxyStore.ts";
import { asTeamEdits, teamRowFor, type TeamEditAccess } from "../team/teamProfileAccess.ts";
import type { DomainRuleChange, ProxyRuleService } from "./ruleService.ts";

export interface ProxyRuleActionDeps {
  profiles: Pick<ProfileStore, "get">;
  profileOptions: Pick<ProfileOptionsStore, "get">;
  proxyStore: Pick<ProxyStore, "record">;
  proxyRules: ProxyRuleService;
  team?: TeamEditAccess;
}

export interface ProxyRuleActions extends ProxyRulePort {
  setDomainProxy(profileId: string, domains: unknown, proxy: unknown): Promise<SetDomainProxyResult>;
  setDomainRules(profileId: string, rules: unknown): Promise<{ results: SetDomainProxyResult[] }>;
  changeDomainRule(profileId: string, ruleId: string, change: DomainRuleChange): Promise<SetDomainProxyResult>;
  removeDomainRule(profileId: string, ruleId: string): Promise<void>;
  check(profileId: string, ruleId: string): Promise<ProxyRuleDto>;
  renew(profileId: string, ruleId: string): Promise<ProxyRuleDto>;
}

// The field name in the activity log of a team.
const DOMAIN_RULES_FIELD = "domainProxies";

// deps is a getter, because buildCore makes the core context after the dispatcher.
export function proxyRuleActions(deps: () => ProxyRuleActionDeps): ProxyRuleActions {
  async function requireProfile(profileId: string) {
    const profile = await deps().profiles.get(profileId);
    if (!profile) throw notFound(`no profile ${profileId}`);
    if (profile.deletedAt) throw profileInTrash(profileId);
    return profile;
  }

  async function edit<T>(profileId: string, write: (rules: ProxyRuleService) => Promise<T>): Promise<T> {
    await requireProfile(profileId);
    const { team, proxyRules } = deps();
    return asTeamEdits(team, [profileId], DOMAIN_RULES_FIELD, () => write(proxyRules));
  }

  // A checkout runs a team profile offline, so the server need not answer.
  async function use<T>(profileId: string, run: (rules: ProxyRuleService) => Promise<T>): Promise<T> {
    await requireProfile(profileId);
    const { team, proxyRules } = deps();
    teamRowFor(team, profileId, "profile.launch", { online: false });
    return run(proxyRules);
  }

  return {
    setTabProxy: (profileId: string, tab: TabId, proxy: unknown) => use(profileId, (rules) => rules.setTab(profileId, tab, proxy)),
    clearTabProxy: (profileId: string, tab: TabId) => use(profileId, (rules) => rules.clearTab(profileId, tab)),
    newTab: (profileId, params, proxy) => use(profileId, (rules) => rules.newTab(profileId, params, proxy)),
    setDomainProxy: (profileId, domains, proxy) => edit(profileId, (rules) => rules.setDomainRule(profileId, domains, proxy)),
    setDomainRules: (profileId, list) => edit(profileId, (rules) => rules.setDomainRules(profileId, list)),
    clearDomainProxy: (profileId, domains) => edit(profileId, (rules) => rules.clearDomains(profileId, domains)),
    changeDomainRule: (profileId, ruleId, change) => edit(profileId, (rules) => rules.changeDomainRule(profileId, ruleId, change)),
    removeDomainRule: (profileId, ruleId) => edit(profileId, (rules) => rules.removeDomainRule(profileId, ruleId)),
    check: (profileId, ruleId) => use(profileId, (rules) => rules.check(profileId, ruleId)),
    renew: (profileId, ruleId) => use(profileId, (rules) => rules.renew(profileId, ruleId)),
    async list(profileId): Promise<ProxyRulesDto> {
      const profile = await requireProfile(profileId);
      const { proxyRules, proxyStore, profileOptions } = deps();
      if (profileOptions.get(profileId).tor) {
        return proxyRules.list(profileId, { label: "TOR", exitIp: null, exitCountry: null });
      }
      const record = profile.proxyId ? proxyStore.record(profile.proxyId) : null;
      return proxyRules.list(
        profileId,
        record && { label: proxyRules.profileLabel(record), exitIp: record.lastExitIp, exitCountry: record.lastExitCountry },
      );
    },
  };
}
