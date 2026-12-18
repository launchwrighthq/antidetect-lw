import { describe, expect, it, vi } from "vitest";
import {
  domainRuleRows,
  NO_DOMAIN_EDITS,
  newRuleId,
  parseDomains,
  putEdit,
  removeRule,
  saveDomainRules,
  type DomainRuleEdit,
} from "../src/app/domainRules.ts";
import { choiceForSave, choiceFromRule, choiceLabel, emptyChoice, unreadSettings } from "../src/app/proxyRuleDraft.ts";
import { makeFakeClient } from "./fakeClient.ts";
import { boardState, fakeProxyRuleCore, sampleDomainRules, staticRule } from "./fakeProxyRules.ts";

function manual(host: string) {
  return { ...emptyChoice(), proxy: { type: "HTTP" as const, host, port: 8080 } };
}

function change(id: string, domains: string[], patch: Partial<DomainRuleEdit> = {}): DomainRuleEdit {
  return { id, isNew: false, domains, choice: null, check: null, ...patch };
}

describe("parseDomains (tab-and-domain-proxy 2.2)", () => {
  it("takes one domain per line, drops a double and normalizes each", () => {
    expect(parseDomains("*.Example.com\nhttps://www.example.org/a\n\nexample.com.", new Set())).toEqual({
      ok: true,
      domains: ["example.com", "www.example.org"],
    });
  });

  it("refuses an empty list, a port, a taken domain and 51 domains", () => {
    expect(parseDomains(" \n", new Set())).toMatchObject({ ok: false, error: expect.stringContaining("at least one domain") });
    expect(parseDomains("example.com:443", new Set())).toMatchObject({ ok: false, error: expect.stringContaining("names a port") });
    expect(parseDomains("WWW.example.com", new Set(["www.example.com"]))).toEqual({
      ok: false,
      error: "www.example.com is in another rule of this profile.",
    });
    const many = Array.from({ length: 51 }, (_, index) => `s${index}.example.com`).join("\n");
    expect(parseDomains(many, new Set())).toMatchObject({ ok: false, error: "A rule holds at most 50 domains." });
  });
});

describe("the domain rules draft", () => {
  it("shows a change on its saved rule, drops a removed rule and puts new rules last", () => {
    const saved = sampleDomainRules();
    let draft = putEdit(NO_DOMAIN_EDITS, change("r-video", ["video.example.org"]), saved[1]!);
    draft = putEdit(draft, change(newRuleId(draft), ["a.example"], { isNew: true, choice: manual("198.51.100.1") }), null);
    draft = removeRule(draft, domainRuleRows(saved, draft)[0]!);
    expect(domainRuleRows(saved, draft).map((row) => [row.id, row.domains])).toEqual([
      ["r-video", ["video.example.org"]],
      ["r-bank", ["bank.example.net"]],
      ["new-1", ["a.example"]],
    ]);
    expect(draft.removed).toEqual(["r-shop"]);
    expect(newRuleId(draft)).toBe("new-2");
  });

  it("drops an edit that changes nothing, and a new rule that is removed again", () => {
    const saved = sampleDomainRules();
    const edited = putEdit(NO_DOMAIN_EDITS, change("r-shop", ["other.example"]), saved[0]!);
    expect(putEdit(edited, change("r-shop", ["shop.example.com"]), saved[0]!)).toEqual(NO_DOMAIN_EDITS);

    const added = putEdit(NO_DOMAIN_EDITS, change("new-1", ["a.example"], { isNew: true, choice: manual("198.51.100.1") }), null);
    expect(removeRule(added, domainRuleRows([], added)[0]!)).toEqual(NO_DOMAIN_EDITS);
  });
});

describe("saveDomainRules", () => {
  function core() {
    const state = boardState();
    const held = () => state.rules.domainRules.map((rule) => [rule.id, rule.domains]);
    return { state, client: makeFakeClient(fakeProxyRuleCore(state)), held };
  }

  it("sends the whole list once: a removal, a moved domain and a new rule", async () => {
    const { client, held } = core();
    const added = change("new-1", ["a.example"], { isNew: true, choice: manual("198.51.100.1") });
    const edits = [change("r-shop", ["shop.example.com", "cdn.example.org"]), change("r-video", ["video.example.org"]), added];
    const results = await saveDomainRules(client, "p1", { edits, removed: ["r-bank"] });
    // No change of a proxy, so no proxy in its entry.
    expect(client.setDomainRules).toHaveBeenCalledExactlyOnceWith("p1", [
      { id: "r-shop", domains: ["shop.example.com", "cdn.example.org"] },
      { id: "r-video", domains: ["video.example.org"] },
      { domains: ["a.example"], proxy: { type: "HTTP", host: "198.51.100.1", port: 8080 } },
    ]);
    expect(results.map(({ rule }) => rule.domains)).toEqual(edits.map((edit) => edit.domains));
    expect(held()).toHaveLength(3);
  });

  it("swaps the domains of two rules", async () => {
    const { client, held } = core();
    const edits = [change("r-shop", ["bank.example.net"]), change("r-bank", ["shop.example.com"])];
    await saveDomainRules(client, "p1", { edits, removed: [] });
    expect(held()).toEqual([
      ["r-shop", ["bank.example.net"]],
      ["r-video", ["video.example.org", "cdn.example.org"]],
      ["r-bank", ["shop.example.com"]],
    ]);
  });

  it("keeps every domain on its rule when the proxy that should take it does not answer", async () => {
    const { client, held } = core();
    const before = held();
    const dead = { choice: manual("dead.example.com") };
    const moved = [change("r-shop", ["shop.example.com", "cdn.example.org"], dead), change("r-video", ["video.example.org"])];
    await expect(saveDomainRules(client, "p1", { edits: moved, removed: [] })).rejects.toMatchObject({ code: "proxy_unreachable" });
    const again = [change("new-1", ["bank.example.net"], { isNew: true, ...dead })];
    await expect(saveDomainRules(client, "p1", { edits: again, removed: ["r-bank"] })).rejects.toMatchObject({ code: "proxy_unreachable" });
    expect(held()).toEqual(before);
  });

  it("keeps a rule that an agent added after the last poll, and answers the changed rules only", async () => {
    const { client, state, held } = core();
    state.rules.domainRules.push(staticRule("r-agent", { domains: ["agent.example.com"] }));
    const results = await saveDomainRules(client, "p1", { edits: [change("r-shop", ["pay.example.com"])], removed: ["r-gone"] });
    expect(results.map(({ rule }) => rule.id)).toEqual(["r-shop"]);
    expect(held()).toContainEqual(["r-agent", ["agent.example.com"]]);
  });

  it("adds a rule that is gone again with its new proxy, and refuses it with none", async () => {
    const { client, held } = core();
    await expect(saveDomainRules(client, "p1", { edits: [change("r-gone", ["a.example"])], removed: [] })).rejects.toThrow(
      "The rule of a.example no longer exists.",
    );
    expect(client.setDomainRules).not.toHaveBeenCalled();
    await saveDomainRules(client, "p1", { edits: [change("r-gone", ["a.example"], { choice: manual("198.51.100.1") })], removed: [] });
    expect(held().at(-1)![1]).toEqual(["a.example"]);
  });

  it("sends nothing for an empty draft, and nothing when it cannot read the list", async () => {
    const { client } = core();
    expect(await saveDomainRules(client, "p1", NO_DOMAIN_EDITS)).toEqual([]);
    expect(client.listProxyRules).not.toHaveBeenCalled();
    const listProxyRules = vi.fn(async () => Promise.reject(new Error("core down")));
    const down = makeFakeClient({ ...fakeProxyRuleCore(boardState()), listProxyRules });
    await expect(saveDomainRules(down, "p1", { edits: [], removed: ["r-shop"] })).rejects.toThrow("core down");
    expect(down.setDomainRules).not.toHaveBeenCalled();
  });
});

describe("the proxy draft of a rule", () => {
  it("starts from the answer of the core with no login", () => {
    const [shop, video] = sampleDomainRules();
    expect(choiceForSave(choiceFromRule(shop!.proxy))).toEqual({ type: "HTTP", host: "198.51.100.20", port: 8080 });
    expect(choiceForSave(choiceFromRule(video!.proxy))).toMatchObject({ source: "provider", provider: "iproyal", country: "US", lifetimeMinutes: 60 });
    expect(unreadSettings(shop!.proxy)).toMatch(/Type the login again/);
    expect(unreadSettings(video!.proxy)).toMatch(/no reputation gate/);
  });

  it("labels an unsaved proxy as the core does", () => {
    expect(choiceLabel(manual("198.51.100.1"))).toBe("HTTP 198.51.100.1:8080");
    expect(choiceLabel(choiceFromRule(sampleDomainRules()[1]!.proxy))).toBe("IPRoyal, United States");
  });
});
