// Tab and domain proxies on FakeSession and on the fake engine (tab-and-domain-proxy spec 2.9).
// The contract daemon has no proxy check service, so each set on a running profile is refused. A
// rule that the core saved for a stopped profile covers the answers of a rule in use.

import { describe, expect, it } from "vitest";
import { InvalidDomain, InvalidProxy, ProxyUnreachable } from "../../../src/errors.ts";
import { rejection, saveDomainRule, script, withSession, type BackendSource } from "../backend.ts";

const SECRET = "secret-value";
// Nothing listens on port 9 of 127.0.0.1.
const DEAD_LINE = `http://user:${SECRET}@127.0.0.1:9`;
const NO_RULES = { profile: null, domainRules: [], tabRules: [] };
const DOMAINS = ["Example.com", "*.example.org"];

export function proxySuite(backend: BackendSource): void {
  describe("proxy", () => {
    it("[proxy.a_fresh_profile_lists_no_proxy] a fresh profile lists no proxy, and a clear changes nothing", () =>
      withSession(backend(), async (session) => {
        expect(await session.listProxies()).toEqual(NO_RULES);
        const tab = await session.tab(session.tabId);
        expect(tab.proxy).toBeNull();
        expect((await tab.clearProxy()).proxy).toBeNull();
        expect(await session.clearDomainProxy(["example.com"])).toEqual([]);
      }));

    it("[proxy.a_dead_proxy_is_refused_and_changes_nothing] a dead proxy throws ProxyUnreachable and changes nothing", () =>
      withSession(backend(), async (session) => {
        const refusal = new ProxyUnreachable("proxy_unreachable", "the proxy does not answer", 422);
        for (const tool of ["set_tab_proxy", "set_domain_proxy", "new_tab"]) script(backend(), session, tool, refusal);
        const tab = await session.tab(session.tabId);
        for (const call of [
          () => tab.setProxy(DEAD_LINE),
          () => session.setDomainProxy(["example.com"], DEAD_LINE),
          () => session.newTab({ proxy: DEAD_LINE }),
        ]) {
          const caught = await rejection(call());
          expect(caught).toBeInstanceOf(ProxyUnreachable);
          expect([caught.code, caught.status]).toEqual(["proxy_unreachable", 422]);
          expect(String(caught)).not.toContain(SECRET);
        }
        expect((await session.tabs()).map((open) => open.proxy)).toEqual([null]);
        expect(await session.listProxies()).toEqual(NO_RULES);
      }));

    it("[proxy.a_bad_domain_and_a_bad_proxy_are_refused] a bad domain and a bad proxy line are refused", () =>
      withSession(backend(), async (session) => {
        const domain = await rejection(session.setDomainProxy(["example.com:8080"], DEAD_LINE));
        expect(domain).toBeInstanceOf(InvalidDomain);
        const proxy = await rejection((await session.tab(session.tabId)).setProxy(`user:${SECRET}@127.0.0.1`));
        expect(proxy).toBeInstanceOf(InvalidProxy);
        expect([domain.code, proxy.code]).toEqual(["invalid_domain", "invalid_proxy"]);
        expect(`${domain} ${proxy}`).not.toContain(SECRET);
      }));

    it("[proxy.a_saved_domain_rule_is_listed_and_cleared] a saved domain rule is listed with no login and cleared domain by domain", async () => {
      const { client, deviceId } = backend();
      const profileId = await client.createProfile(deviceId, { name: "contract-node-domain-rule" });
      try {
        await saveDomainRule(backend(), profileId, DOMAINS, DEAD_LINE);
        await using session = await client.open(profileId);
        if (backend().scripted) await session.setDomainProxy(DOMAINS, DEAD_LINE);
        const rules = await session.listProxies();
        const [rule] = rules.domainRules;
        expect([rules.domainRules.length, rules.tabRules.length]).toEqual([1, 0]);
        expect([rule!.kind, rule!.tabs, [...rule!.domains].sort()]).toEqual(["domain", [], ["example.com", "example.org"]]);
        expect([rule!.proxy?.label, rule!.proxy?.hasLogin]).toEqual(["HTTP 127.0.0.1:9", true]);
        expect(JSON.stringify(rules)).not.toContain(SECRET);
        expect(await session.clearDomainProxy(["example.org"])).toEqual(["example.org"]);
        expect((await session.listProxies()).domainRules.map((left) => left.domains)).toEqual([["example.com"]]);
        expect(await session.clearDomainProxy(["example.com"])).toEqual(["example.com"]);
        expect((await session.listProxies()).domainRules).toEqual([]);
      } finally {
        await client.deleteProfile(profileId);
      }
    });
  });
}
