// The site_open_in_other_tab warning (tab-and-domain-proxy spec 2.6, R7).

import { describe, expect, it } from "vitest";
import type { TabInfo } from "@antidetect/contracts";
import { openOnOtherRoute, pageHostOf, siteOf } from "../../src/proxyRules/ruleWarnings.ts";

function tab(id: string, url: string, proxyRule?: string): TabInfo {
  return { id, url, title: "", windowId: "w1", active: false, default: false, ...(proxyRule === undefined ? {} : { proxyRule }) };
}

describe("the site of a page", () => {
  it.each([
    ["https://www.example.com/a", "example.com"],
    ["https://a.b.example.co.uk/", "example.co.uk"],
    ["https://example.co/", "example.co"],
    ["http://localhost:3000/", "localhost"],
    ["http://198.51.100.7/", "198.51.100.7"],
    ["http://[2001:db8::1]/", "2001:db8::1"],
  ])("of %s is %s", (url, site) => {
    expect(siteOf(pageHostOf(url)!)).toBe(site);
  });

  it.each(["about:blank", "data:text/html,x", "chrome://newtab/", ""])("is none for %s", (url) => {
    expect(pageHostOf(url)).toBeNull();
  });
});

describe("a site on another route", () => {
  const site = new Set(["example.com"]);

  it("is seen on a tab with another rule and on a tab with none", () => {
    expect(openOnOtherRoute(site, "a", [tab("1", "https://www.example.com/", "a"), tab("2", "https://mail.example.com/", "b")], [])).toBe(true);
    expect(openOnOtherRoute(site, "a", [tab("1", "https://mail.example.com/")], [])).toBe(true);
  });

  it("is not seen with one rule for every tab of the site, or for another site", () => {
    expect(openOnOtherRoute(site, "a", [tab("1", "https://www.example.com/", "a"), tab("2", "https://mail.example.com/", "a")], [])).toBe(false);
    expect(openOnOtherRoute(site, "a", [tab("1", "https://example.org/", "b"), tab("2", "about:blank", "b")], [])).toBe(false);
  });

  it("counts a domain rule before the rule of the tab", () => {
    const domains = [{ domain: "example.com", rule: "d" }];
    expect(openOnOtherRoute(site, "d", [tab("1", "https://www.example.com/", "a"), tab("2", "https://mail.example.com/")], domains)).toBe(false);
  });
});
