// D3: each link rule of spec 2.5 keeps or drops its fixture link, the pick
// leans to the upper half, and the click point stays 2 px inside the box.

import { describe, expect, it } from "vitest";
import type { Box } from "@antidetect/contracts";
import { phrasesOf } from "../../src/warmup/cookieBanner.ts";
import type { PageLink, Viewport } from "../../src/warmup/linkRead.ts";
import { clickPoint, isInternalHost, keepLink, linkDropReason, pickLink, type LinkContext, type LinkDropReason } from "../../src/warmup/linkRules.ts";
import { createSeededRandom } from "../../src/warmup/seededRandom.ts";
import { fakePhrases, loadFixture } from "./fakeRobotTools.ts";

interface RuleFixture {
  context: { hosts: string[]; pageUrl: string; viewport: Viewport };
  cases: Array<{ name: string; link: PageLink & { target?: string }; expect: LinkDropReason | null }>;
}

const fixture = loadFixture<RuleFixture>("link-rules.json");
const context: LinkContext = { ...fixture.context, denyPhrases: phrasesOf(fakePhrases, "de-DE", "deny") };

describe("link rules (spec 2.5)", () => {
  it.each(fixture.cases.map((entry) => [entry.name, entry] as const))("%s", (_name, entry) => {
    const link = { ...entry.link, target: entry.link.target ?? "" };
    expect(linkDropReason(link, context)).toBe(entry.expect);
    expect(keepLink(link, context)).toBe(entry.expect === null);
  });

  it("covers every drop reason with a fixture", () => {
    const reasons = new Set(fixture.cases.map((entry) => entry.expect));
    for (const reason of ["external", "new_tab", "scheme", "fragment", "download", "denied", "small", "outside", null]) expect(reasons).toContain(reason);
  });

  it("drops the deny phrases of the profile language only when that language is asked", () => {
    const link = { href: "https://www.news.example/warenkorb", text: "Korb", target: "", box: { x: 10, y: 10, width: 60, height: 20 } };
    expect(keepLink(link, { ...context, denyPhrases: phrasesOf(fakePhrases, "fr-FR", "deny") })).toBe(true);
    expect(keepLink(link, context)).toBe(false);
  });

  it("treats a subdomain of the site host without www. as internal", () => {
    expect(isInternalHost("www.news.example", "www.news.example")).toBe(true);
    expect(isInternalHost("sport.news.example", "www.news.example")).toBe(true);
    expect(isInternalHost("news.example.evil", "www.news.example")).toBe(false);
    expect(isInternalHost("fakenews.example", "news.example")).toBe(false);
  });
});

describe("pick and click point", () => {
  const viewport = { width: 1280, height: 720 };
  const box = (y: number): Box => ({ x: 100, y, width: 200, height: 20 });

  it("clicks at least 2 px inside each edge of the box", () => {
    const random = createSeededRandom("click-point");
    const boxes: Box[] = [box(100), { x: 5, y: 5, width: 8, height: 8 }, { x: 1000, y: 600, width: 33.5, height: 11 }];
    for (let draw = 0; draw < 500; draw += 1) {
      const target = boxes[draw % boxes.length] as Box;
      const point = clickPoint(target, random);
      expect(point.x).toBeGreaterThanOrEqual(target.x + 2);
      expect(point.x).toBeLessThanOrEqual(target.x + target.width - 2);
      expect(point.y).toBeGreaterThanOrEqual(target.y + 2);
      expect(point.y).toBeLessThanOrEqual(target.y + target.height - 2);
    }
  });

  it("weights links of the upper half of the viewport", () => {
    const upper = { href: "https://a.example/up", text: "up", target: "", box: box(100) };
    const lower = { href: "https://a.example/down", text: "down", target: "", box: box(600) };
    const random = createSeededRandom("pick");
    let upperPicks = 0;
    for (let draw = 0; draw < 3000; draw += 1) if (pickLink([upper, lower], random, viewport) === upper) upperPicks += 1;
    expect(upperPicks / 3000).toBeGreaterThan(0.6);
    expect(upperPicks / 3000).toBeLessThan(0.73);
  });
});
