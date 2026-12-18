// The cookies_file column of a CSV create row through the cookie file service
// of cookie-import-export (bulk-actions spec 2.9, 2.12, D9, D16). A good file
// queues a pending import for the first launch; a file that fails leaves no
// profile, proxy row, cookie import row or user-data-dir.

import { existsSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CookieImportStore } from "../src/cookieImportStore.ts";
import { cookieImportPort } from "../src/cookieImportPort.ts";
import { CookieService } from "../src/cookieService.ts";
import { itemFailure } from "../src/batchRunner.ts";
import { planCreateFromCsv, previewCsv } from "../src/csvBatch.ts";
import { runItems, startCreateHarness, type CreateHarness } from "./support/createHarness.ts";

const FUTURE = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
const PAST = Math.floor(Date.now() / 1000) - 24 * 3600;

function cookieJson(expires: number): string {
  return JSON.stringify([
    { name: "sid", value: "fake-session", domain: ".example.com", path: "/", expirationDate: expires, secure: true },
    { name: "pref", value: "fake-pref", domain: "example.com", path: "/", expirationDate: expires },
  ]);
}

describe("CSV cookies_file column", () => {
  let core: CreateHarness;
  let store: CookieImportStore;

  beforeEach(async () => {
    core = await startCreateHarness();
    store = new CookieImportStore(core.db, core.keychain);
    core.ctx.cookieImports = store;
  });

  afterEach(async () => {
    await core.dispose();
  });

  function deps() {
    const service = new CookieService({ profiles: core.ctx.profiles, sessions: core.ctx.sessions, store, proxyStore: core.ctx.proxyStore });
    return core.deps({ cookies: cookieImportPort(service) });
  }

  async function userDataDirs(): Promise<string[]> {
    const root = join(core.dir, "user-data");
    return existsSync(root) ? readdir(root) : [];
  }

  function importRows(): number {
    return (core.db.prepare("SELECT COUNT(*) AS count FROM cookie_imports").get() as { count: number }).count;
  }

  it("D16: a row with a cookies file creates the profile and queues the import for its first launch", async () => {
    const file = join(core.dir, "cookies.json");
    await writeFile(file, cookieJson(FUTURE));
    const csv = `name,cookies_file\nWith-Cookies,${file}\n`;

    expect((await previewCsv(deps(), { csv })).rows[0]!.errors).toEqual([]);
    const [outcome] = await runItems(await planCreateFromCsv(deps(), { csv }));

    const id = (outcome as { resultProfileId: string }).resultProfileId;
    expect((await core.api.getProfile(id)).name).toBe("With-Cookies");
    expect(store.pending(id)).toMatchObject({ format: "json", mode: "merge", ready: 2, skipped: 0 });
  });

  it.each([
    ["a file that does not parse", "invalid_cookie_file", "{not json"],
    ["a file with only expired cookies", "no_cookies_to_import", cookieJson(PAST)],
  ])("D9: %s fails the row with %s and leaves nothing behind", async (_case, code, text) => {
    const file = join(core.dir, "cookies.json");
    await writeFile(file, text);
    const csv = `name,proxy,cookies_file\nBad-Cookies,socks5://cu:cp@203.0.113.7:1080,${file}\n`;

    const [outcome] = await runItems(await planCreateFromCsv(deps(), { csv }));

    expect(outcome).toBeInstanceOf(Error);
    expect(itemFailure(outcome).code).toBe(code);
    expect(await core.api.listProfiles()).toEqual([]);
    expect(core.db.prepare("SELECT COUNT(*) AS count FROM proxies").get()).toEqual({ count: 0 });
    expect(importRows()).toBe(0);
    expect(await userDataDirs()).toEqual([]);
  });

  it("fails a row whose cookies file is missing with cookies_file_unreadable", async () => {
    const csv = `name,cookies_file\nMissing,${join(core.dir, "absent.json")}\n`;
    const [outcome] = await runItems(await planCreateFromCsv(deps(), { csv }));
    expect(itemFailure(outcome).code).toBe("cookies_file_unreadable");
    expect(await core.api.listProfiles()).toEqual([]);
  });

  it("gives a relative path a row error in the preview", async () => {
    const preview = await previewCsv(deps(), { csv: "name,cookies_file\nRelative,cookies.json\n" });
    expect(preview.rows[0]!.errors.map((error) => [error.column, error.code])).toEqual([["cookies_file", "cookies_file_not_absolute"]]);
  });
});
