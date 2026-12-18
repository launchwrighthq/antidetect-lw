// The search page and detail page parsers on recorded pages (extensions-marketplace spec 2.4,
// 2.5, 3.3 "Search parser", D3, R4). The fixtures are cuts of real pages, see
// tests/fixtures/webstore/README.md.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseDetailPage } from "../src/storeCatalog/detailPageParser.ts";
import { parseSearchPage, StoreSearchUnreadableError } from "../src/storeCatalog/searchPageParser.ts";

const FIXTURES = join(import.meta.dirname, "fixtures", "webstore");
const fixture = (name: string): string => readFileSync(join(FIXTURES, name), "utf8");
const dataScript = (data: string): string =>
  `<html><body><script>AF_initDataCallback({key: 'ds:1', hash: '2', data:${data}, sideChannel: {}});</script></body></html>`;

describe("parseSearchPage", () => {
  it("reads the id, name, icon URL, description, rating and user count of each result", () => {
    const results = parseSearchPage(fixture("search-metamask.html"));
    expect(results.map((result) => result.id)).toEqual([
      "nkbihfbeogaeaoehlefnkodbefgpgknn",
      "ljfoeinjpaedjfecbmggjgodbgkmjkjk",
      "mahcgcpkjgjmocbiamgifgplmhcmafkg",
      "lnbihfeiolndghgobjcmdafbblglkdnp",
    ]);
    expect(results[0]).toEqual({
      id: "nkbihfbeogaeaoehlefnkodbefgpgknn",
      name: "MetaMask",
      description: "The world's most trusted crypto wallet",
      iconUrl:
        "https://lh3.googleusercontent.com/EQpmNpyWc98Rhu0bDzuPPS8ivQN2xZoc-saVhYHm5394wqS6eCRI5KyQFtxQf1z-OgS5HYVxvnUX8iv3uWy5jM2maw",
      users: 12000000,
      rating: 2.0672268907563027,
      ratingCount: 5948,
    });
    expect(results.map((result) => result.name)).toEqual([
      "MetaMask",
      "MetaMask Flask DEVELOPMENT BUILD",
      "MetaShield Pro",
      "MetaSpend - MetaMask Card sync",
    ]);
    for (const result of results) expect(result.iconUrl).toMatch(/^https:\/\/lh3\.googleusercontent\.com\//);
  });

  it("gives an empty list for the recorded page with no results", () => {
    expect(parseSearchPage(fixture("search-empty.html"))).toEqual([]);
  });

  it("gives null for the values that a result does not carry", () => {
    const id = "a".repeat(32);
    const results = parseSearchPage(dataScript(`[[[["${id}",null,"Bare",null,null,null,null]]]]`));
    expect(results).toEqual([{ id, name: "Bare", description: "", iconUrl: null, users: null, rating: null, ratingCount: null }]);
  });

  const unreadable: [string, string][] = [
    ["a page with no data script", "<html><body><h1>Chrome Web Store</h1></body></html>"],
    ["a consent page", "<html><body><form action=\"https://consent.google.com/save\"></form></body></html>"],
    ["a data script with no result array and no empty state", dataScript('[[1,0],["some other data"]]')],
    ["a data script that is not JSON", dataScript("[[1,0]")],
    ["a result array with no name", dataScript(`[[[["${"a".repeat(32)}","https://lh3.googleusercontent.com/x",null]]]]`)],
  ];
  for (const [label, html] of unreadable) {
    it(`fails with StoreSearchUnreadableError for ${label}`, () => {
      expect(() => parseSearchPage(html)).toThrow(StoreSearchUnreadableError);
    });
  }
});

describe("parseDetailPage", () => {
  it("reads the icon URL, the name and the description from the Open Graph tags", () => {
    expect(parseDetailPage(fixture("detail-metamask.html"))).toEqual({
      name: "MetaMask",
      description: "The world's most trusted crypto wallet",
      iconUrl:
        "https://lh3.googleusercontent.com/EQpmNpyWc98Rhu0bDzuPPS8ivQN2xZoc-saVhYHm5394wqS6eCRI5KyQFtxQf1z-OgS5HYVxvnUX8iv3uWy5jM2maw=s128-rj-sc0x00ffffff",
    });
  });

  it("gives null for the page of an id that the store does not know", () => {
    expect(parseDetailPage(fixture("detail-unknown.html"))).toBeNull();
  });

  it("gives null for a page with no Open Graph tags", () => {
    expect(parseDetailPage("<html><head><title>x</title></head></html>")).toBeNull();
  });
});
