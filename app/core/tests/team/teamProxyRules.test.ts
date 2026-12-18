// The proxy rules of a team profile (tab-and-domain-proxy spec 2.8, R6): a domain rule travels
// in the encrypted team record and needs profile.edit, a tab rule travels in the archive and
// needs profile.launch.

import { mkdtempSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { proxyRuleActions } from "../../src/proxyRules/ruleActions.ts";
import { stubLeaseChecker } from "../support/proxyHarness.ts";
import { GROUP, startTeamTestCore, type TeamTestCore } from "./teamTestCore.ts";
import { StubTeamServer } from "./teamProfileStub.ts";

const PROXY = { type: "HTTP", host: "rule.example.test", port: 8080, username: "rule-user", password: "Rule-Pass-7714" };
const TAB_PROXY = "http://tab-user:Tab-Pass-3381@203.0.113.40:3128";

describe("the proxy rules of a team profile", () => {
  let root: string;
  let server: StubTeamServer;
  let coreA: TeamTestCore;
  let coreB: TeamTestCore;
  let id: string;

  const actions = (core: TeamTestCore) => proxyRuleActions(() => core.context);
  const rulesOf = async (core: TeamTestCore) => core.context.proxyRuleRecords.domainRules(id);

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "team-rules-"));
    server = new StubTeamServer();
    await mkdir(join(root, "a"));
    await mkdir(join(root, "b"));
    coreA = await startTeamTestCore(join(root, "a"), server, { machine: "laptop", checker: stubLeaseChecker("DE") });
    coreB = await startTeamTestCore(join(root, "b"), server, { machine: "desktop", checker: stubLeaseChecker("DE") });
    id = await coreA.createProfile("Shared");
    await coreA.team.sync.share(id, GROUP);
    await coreB.team.list.refresh();
  });

  afterEach(async () => {
    await coreA.close();
    await coreB.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("send a domain rule with its login to the other machine in the record, encrypted", async () => {
    await actions(coreA).setDomainProxy(id, ["shop.example.com"], PROXY);
    await coreB.team.list.refresh();
    expect(await rulesOf(coreB)).toEqual(await rulesOf(coreA));
    expect((await rulesOf(coreB))[0]).toMatchObject({ domains: ["shop.example.com"], proxy: PROXY });
    expect(JSON.stringify([...server.profiles.values()])).not.toMatch(/Rule-Pass-7714|rule\.example\.test|shop\.example\.com/);
    expect(coreA.events.at(-1)).toMatchObject({ action: "profile.edited", detail: { fields: ["domainProxies"] } });

    const [rule] = await rulesOf(coreB);
    await actions(coreB).changeDomainRule(id, rule!.id, { domains: ["cdn.example.net"] });
    await actions(coreB).setDomainProxy(id, ["second.example.com"], "http://second.example.test:80");
    await coreA.team.list.refresh();
    expect((await rulesOf(coreA)).map((saved) => saved.domains)).toEqual([["cdn.example.net"], ["second.example.com"]]);
    // The unchanged proxy kept its row.
    expect(coreA.db.prepare("SELECT COUNT(*) FROM proxies").pluck().get()).toBe(2);
    await actions(coreA).clearDomainProxy(id, ["cdn.example.net", "second.example.com"]);
    await coreB.team.list.refresh();
    expect(await rulesOf(coreB)).toEqual([]);
    expect(coreB.db.prepare("SELECT COUNT(*) FROM proxies").pluck().get()).toBe(0);
  });

  it("send a whole list as one edit", async () => {
    await actions(coreA).setDomainRules(id, [
      { domains: ["one.example.com"], proxy: PROXY },
      { domains: ["two.example.com"], proxy: "http://second.example.test:80" },
    ]);
    const edits = () => coreA.events.filter((event) => event.action === "profile.edited");
    expect(edits()).toMatchObject([{ detail: { fields: ["domainProxies"] } }]);
    const [one, two] = await rulesOf(coreA);
    await actions(coreA).setDomainRules(id, [
      { id: two!.id, domains: ["one.example.com"] },
      { id: one!.id, domains: ["two.example.com"] },
    ]);
    expect(edits()).toHaveLength(2);
    await coreB.team.list.refresh();
    expect(await rulesOf(coreB)).toEqual(await rulesOf(coreA));
    expect((await rulesOf(coreB)).map((rule) => [rule.id, rule.domains])).toEqual([[one!.id, ["two.example.com"]], [two!.id, ["one.example.com"]]]);
  });

  it("leave the local rules as they are for a record from before the rules", async () => {
    await actions(coreA).setDomainProxy(id, ["shop.example.com"], PROXY);
    const { domainRules: _rules, ...legacy } = await coreA.team.sync.buildRecord(id);
    await coreA.team.sync.applyRecord(id, GROUP, { ...legacy, notes: "older core" });
    expect(await rulesOf(coreA)).toHaveLength(1);
  });

  it("put the old rules back when the server refuses the edit", async () => {
    await actions(coreA).setDomainProxy(id, ["shop.example.com"], PROXY);
    const before = await rulesOf(coreA);
    // The edit of the other machine makes the record version of this core stale.
    await coreB.team.list.refresh();
    await actions(coreB).setDomainProxy(id, ["other.example.com"], "http://other.example.test:80");
    await expect(actions(coreA).clearDomainProxy(id, ["shop.example.com"])).rejects.toMatchObject({ code: "record_changed" });
    expect(await rulesOf(coreA)).toEqual(before);
  });

  it("need profile.edit for a domain rule and profile.launch for a tab rule", async () => {
    coreA.identity.role = "viewer";
    coreA.identity.grants = { [GROUP]: "viewer" };
    await expect(actions(coreA).setDomainProxy(id, ["shop.example.com"], PROXY)).rejects.toMatchObject({
      statusCode: 403,
      code: "forbidden_role",
      fields: { action: "profile.edit" },
    });
    await expect(actions(coreA).setDomainRules(id, [])).rejects.toMatchObject({ code: "forbidden_role", fields: { action: "profile.edit" } });
    await expect(actions(coreA).setTabProxy(id, "tab-1", TAB_PROXY)).rejects.toMatchObject({
      code: "forbidden_role",
      fields: { action: "profile.launch" },
    });
    expect(await rulesOf(coreA)).toEqual([]);
  });

  it("send a tab rule with its login in the archive, and replace it with the next revision", async () => {
    await coreA.sessions.launch(id);
    const [tab] = await coreA.sessions.get(id)!.automation.listTabs();
    const set = await actions(coreA).setTabProxy(id, tab!.id, TAB_PROXY);
    await coreA.sessions.stop(id);
    await coreA.team.sync.idle(id);

    await coreB.team.list.refresh();
    await coreB.sessions.launch(id);
    const tabRules = () =>
      coreB.db.prepare("SELECT r.id, x.host, x.username, x.credential_ref FROM proxy_rules r JOIN proxies x ON x.id = r.proxy_id WHERE r.kind = 'tab'").all();
    const rows = tabRules() as Array<{ credential_ref: string }>;
    expect(rows).toMatchObject([{ id: set.rule.id, host: "203.0.113.40", username: "tab-user" }]);
    expect(await coreB.context.keychain.get(rows[0]!.credential_ref)).toBe("Tab-Pass-3381");
    await coreB.sessions.stop(id);
    await coreB.team.sync.idle(id);

    // The tab lost its proxy on the first machine, so the next revision has no tab rule.
    await coreA.team.list.refresh();
    await coreA.sessions.launch(id);
    coreA.db.prepare("DELETE FROM proxy_rules").run();
    await coreA.sessions.stop(id);
    await coreA.team.sync.idle(id);
    await coreB.team.list.refresh();
    await coreB.sessions.launch(id);
    expect(tabRules()).toEqual([]);
    expect(coreB.db.prepare("SELECT COUNT(*) FROM proxies").pluck().get()).toBe(0);
  }, 60_000);
});
