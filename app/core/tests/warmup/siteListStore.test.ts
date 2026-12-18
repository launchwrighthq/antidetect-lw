// The user site lists next to the built-in ones (spec 2026-11-22-profile-warmup
// 2.4, 2.14, rows D4 and R1 for the list part) over a real SQLite app database.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Db } from "@antidetect/profiles";
import { HttpError } from "../../src/errors.ts";
import { loadBuiltinSiteLists } from "../../src/warmup/siteLists.ts";
import { WarmupLoginWallStore } from "../../src/warmup/loginWallStore.ts";
import { MAX_USER_LIST_SITES, WarmupSiteListStore } from "../../src/warmup/siteListStore.ts";

const builtins = loadBuiltinSiteLists();
const notInUse = (): boolean => false;

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "My German news",
    country: "DE",
    sites: [
      { url: "https://www.tagesschau.de/", theme: "news" },
      { url: "http://127.0.0.1:4970/fixture/links.html", theme: "reference" },
    ],
    ...overrides,
  };
}

function refusal(action: () => unknown): HttpError {
  try {
    action();
  } catch (error) {
    if (error instanceof HttpError) return error;
    throw error;
  }
  throw new Error("the action did not refuse");
}

describe("WarmupSiteListStore", () => {
  let dir: string;
  let db: Db;
  let store: WarmupSiteListStore;
  let loginWalls: WarmupLoginWallStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "warmup-site-lists-"));
    db = openDatabase(join(dir, "app.db"));
    loginWalls = new WarmupLoginWallStore(db);
    store = new WarmupSiteListStore(db, builtins, loginWalls);
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates a user list with the language and search engine of its country", () => {
    const list = store.create({ ...body(), searchTerms: [" wetter berlin "] });
    expect(list.id).toMatch(/^sitelist-[0-9a-f-]{36}$/);
    expect(list).toMatchObject({ name: "My German news", country: "DE", builtIn: false, language: "de", searchEngine: "https://www.google.de/", searchTerms: ["wetter berlin"], checkedAt: null });
    expect(list.sites).toHaveLength(2);
    expect(store.get(list.id)).toEqual(list);
  });

  it("takes the language of the first locale of the country", () => {
    expect(store.create(body({ country: "BE" })).language).toBe("fr");
    expect(store.create(body({ country: "global" }))).toMatchObject({ language: "en", searchEngine: "https://www.google.com/" });
  });

  it("lists built-in lists first, then user lists by name", () => {
    store.create(body({ name: "zebra" }));
    store.create(body({ name: "Alpha", country: "FR", sites: [{ url: "https://www.lemonde.fr/", theme: "news" }] }));
    const summaries = store.list();
    expect(summaries.slice(0, builtins.length).every((summary) => summary.builtIn)).toBe(true);
    expect(summaries.slice(builtins.length).map((summary) => summary.name)).toEqual(["Alpha", "zebra"]);
    const de = summaries.find((summary) => summary.id === "builtin:DE");
    expect(de).toMatchObject({ name: "Germany", country: "DE", builtIn: true });
    expect(de?.siteCount).toBeGreaterThanOrEqual(20);
    expect(de?.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const alpha = summaries.find((summary) => summary.name === "Alpha");
    expect(alpha).toMatchObject({ themes: ["news"], siteCount: 1, checkedAt: null });
  });

  it("M1: names the entries with a login wall on three sessions in a row", () => {
    const created = store.create(body());
    const walled = { walled: ["www.tagesschau.de"], clear: ["127.0.0.1"] };
    loginWalls.recordSession(walled, "2026-11-21T09:00:00.000Z");
    loginWalls.recordSession(walled, "2026-11-22T09:00:00.000Z");
    expect(store.list().find((summary) => summary.id === created.id)?.loginWalls).toEqual([]);
    loginWalls.recordSession(walled, "2026-11-23T09:00:00.000Z");
    const summary = store.list().find((entry) => entry.id === created.id);
    expect(summary?.loginWalls).toEqual([{ url: "https://www.tagesschau.de/", sessions: 3 }]);
    const builtinDe = store.list().find((entry) => entry.id === "builtin:DE");
    expect(builtinDe?.loginWalls.map((entry) => [new URL(entry.url).hostname, entry.sessions])).toEqual([["www.tagesschau.de", 3]]);
  });

  it("M1: drops the warning after a session reaches the site with no wall", () => {
    const created = store.create(body());
    for (let session = 0; session < 3; session += 1) loginWalls.recordSession({ walled: ["www.tagesschau.de"], clear: [] }, "2026-11-23T09:00:00.000Z");
    loginWalls.recordSession({ walled: [], clear: ["www.tagesschau.de"] }, "2026-11-24T09:00:00.000Z");
    expect(store.list().find((summary) => summary.id === created.id)?.loginWalls).toEqual([]);
  });

  it("edits a user list", () => {
    const created = store.create(body());
    const updated = store.update(created.id, body({ name: "Renamed", country: "AT", sites: [{ url: "https://orf.at/", theme: "news" }] }));
    expect(updated).toMatchObject({ id: created.id, name: "Renamed", country: "AT", language: "de", searchEngine: "https://www.google.at/" });
    expect(store.get(created.id).sites).toEqual([{ url: "https://orf.at/", theme: "news" }]);
  });

  it("deletes a user list", () => {
    const created = store.create(body());
    store.delete(created.id, notInUse);
    expect(refusal(() => store.get(created.id)).statusCode).toBe(404);
  });

  it("refuses to change or delete a built-in list with read_only", () => {
    const update = refusal(() => store.update("builtin:DE", body()));
    expect(update).toMatchObject({ statusCode: 409, code: "read_only" });
    const remove = refusal(() => store.delete("builtin:DE", notInUse));
    expect(remove).toMatchObject({ statusCode: 409, code: "read_only" });
    expect(store.get("builtin:DE").builtIn).toBe(true);
  });

  it("refuses to delete a list of an active plan with in_use", () => {
    const created = store.create(body());
    const asked: string[] = [];
    const error = refusal(() =>
      store.delete(created.id, (id) => {
        asked.push(id);
        return true;
      }),
    );
    expect(error).toMatchObject({ statusCode: 409, code: "in_use" });
    expect(asked).toEqual([created.id]);
    expect(store.get(created.id).id).toBe(created.id);
  });

  it("answers 404 for an unknown list", () => {
    expect(refusal(() => store.get("sitelist-missing")).statusCode).toBe(404);
    expect(refusal(() => store.update("sitelist-missing", body())).statusCode).toBe(404);
    expect(refusal(() => store.delete("sitelist-missing", notInUse)).statusCode).toBe(404);
  });

  const tooMany = Array.from({ length: MAX_USER_LIST_SITES + 1 }, (_, index) => ({ url: `https://example.com/${index}`, theme: "news" }));
  it.each([
    ["name", body({ name: "  " })],
    ["country", body({ country: "XX" })],
    ["country", body({ country: "de" })],
    ["sites", body({ sites: [] })],
    ["sites", body({ sites: tooMany })],
    ["sites[1].url", body({ sites: [{ url: "https://a.de/", theme: "news" }, { url: "ftp://a.de/", theme: "news" }] })],
    ["sites[0].url", body({ sites: [{ url: "not a url", theme: "news" }] })],
    ["sites[0].theme", body({ sites: [{ url: "https://a.de/", theme: "gossip" }] })],
    ["searchTerms", body({ searchTerms: ["ok", ""] })],
    ["body", null],
  ])("refuses a bad %s with invalid_site_list", (field, input) => {
    const error = refusal(() => store.create(input));
    expect(error).toMatchObject({ statusCode: 422, code: "invalid_site_list", fields: { field } });
    expect(store.list().filter((summary) => !summary.builtIn)).toHaveLength(0);
  });

  it("checks the body of an update too", () => {
    const created = store.create(body());
    expect(refusal(() => store.update(created.id, body({ sites: [] })))).toMatchObject({ code: "invalid_site_list", fields: { field: "sites" } });
  });

  it("gives the built-in and the user lists of one country", () => {
    const de = store.create(body());
    store.create(body({ country: "FR", sites: [{ url: "https://www.lemonde.fr/", theme: "news" }] }));
    expect(store.forCountry("DE").map((list) => list.id)).toEqual(["builtin:DE", de.id]);
    expect(store.forCountry("global").map((list) => list.id)).toEqual(["builtin:global"]);
  });
});
