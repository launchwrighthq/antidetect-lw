// The built-in site lists and the phrase file (spec 2026-11-22-profile-warmup
// 2.4, 3.3 "Built-in lists", row D4).

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { LOCALES, isWarmupTheme } from "@antidetect/contracts";
import { loadBuiltinSiteLists, siteListCountryName } from "../../src/warmup/siteLists.ts";
import { loadWarmupPhrases, phrasesFor, primaryLanguage } from "../../src/warmup/phrases.ts";

const countries = [...new Set(LOCALES.map((locale) => locale.country))];
const languages = [...new Set(LOCALES.map((locale) => primaryLanguage(locale.id)))];

describe("built-in site lists", () => {
  const lists = loadBuiltinSiteLists();

  it("has one list per locale country plus the global list", () => {
    expect(countries).toHaveLength(37);
    expect(lists.map((list) => list.country).sort()).toEqual([...countries, "global"].sort());
  });

  it.each([...countries, "global"])("list %s meets the minimums of 2.4", (country) => {
    const list = lists.find((entry) => entry.country === country);
    expect(list).toBeDefined();
    if (!list) return;
    expect(list.id).toBe(`builtin:${country}`);
    expect(list.builtIn).toBe(true);
    expect(list.sites.length).toBeGreaterThanOrEqual(20);
    expect(new Set(list.sites.map((site) => site.theme)).size).toBeGreaterThanOrEqual(4);
    expect(list.searchTerms.length).toBeGreaterThanOrEqual(10);
    expect(list.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new URL(list.searchEngine ?? "").protocol).toBe("https:");
    for (const site of list.sites) {
      expect(["http:", "https:"]).toContain(new URL(site.url).protocol);
      expect(isWarmupTheme(site.theme)).toBe(true);
      if (site.video) expect(site.videoPath).toMatch(/^\//);
    }
    expect(new Set(list.sites.map((site) => site.url)).size).toBe(list.sites.length);
  });

  it("uses the language of the country's first locale", () => {
    for (const country of countries) {
      const locale = LOCALES.find((entry) => entry.country === country);
      expect(lists.find((list) => list.country === country)?.language).toBe(primaryLanguage(locale?.id ?? ""));
    }
  });

  it("names a list after its country", () => {
    expect(lists.find((list) => list.country === "DE")?.name).toBe("Germany");
    expect(siteListCountryName("global")).toBe("Global");
  });
});

describe("loadBuiltinSiteLists on a bad folder", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  function folderWith(file: string, content: string): URL {
    dir = mkdtempSync(join(tmpdir(), "warmup-sites-"));
    writeFileSync(join(dir, file), content);
    return pathToFileURL(`${dir}/`);
  }

  it("names the file of a list with too few sites", () => {
    const body = { country: "DE", language: "de", searchEngine: "https://www.google.de/", searchTerms: Array(10).fill("wetter"), sites: [{ url: "https://a.de/", theme: "news" }], checkedAt: null };
    expect(() => loadBuiltinSiteLists(folderWith("DE.json", JSON.stringify(body)))).toThrow(/^DE\.json: sites holds 1 entries/);
  });

  it("names the file that is not JSON", () => {
    expect(() => loadBuiltinSiteLists(folderWith("FR.json", "{"))).toThrow(/^FR\.json: the file is not valid JSON/);
  });

  it("refuses a list in the file of another country", () => {
    const body = { country: "DE", language: "de", searchEngine: "https://www.google.de/", searchTerms: [], sites: [], checkedAt: null };
    expect(() => loadBuiltinSiteLists(folderWith("AT.json", JSON.stringify(body)))).toThrow(/^AT\.json: a list of country DE belongs in DE\.json/);
  });
});

describe("consent-phrases.json", () => {
  const phrases = loadWarmupPhrases();

  it.each([...languages, "en"])("covers language %s with accept, reject, play and deny", (language) => {
    const set = phrases[language];
    expect(set).toBeDefined();
    for (const kind of ["accept", "reject", "play", "deny"] as const) expect(set?.[kind].length).toBeGreaterThan(0);
  });

  it("holds no accept phrase that starts a reject phrase of the merged set", () => {
    for (const language of languages) {
      const set = phrasesFor(phrases, language);
      for (const accept of set.accept) {
        const clash = set.reject.find((reject) => reject.toLowerCase().startsWith(accept.toLowerCase()));
        expect(clash, `${language}: "${accept}" starts "${clash}"`).toBeUndefined();
      }
    }
  });

  it("merges a language set with English, language first", () => {
    const set = phrasesFor(phrases, "de-AT");
    expect(set.accept[0]).toBe("Alle akzeptieren");
    expect(set.accept).toContain("Accept all");
    expect(set.deny).toContain("warenkorb");
    expect(set.deny).toContain("cart");
    expect(new Set(set.accept).size).toBe(set.accept.length);
  });

  it("gives English alone for a language with no set", () => {
    expect(phrasesFor(phrases, "xx")).toEqual(phrases.en);
  });
});
