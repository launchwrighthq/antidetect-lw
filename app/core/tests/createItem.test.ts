// A create row is all or nothing (bulk-actions spec 2.9, D9): a failure after the
// profile row exists removes the profile with its proxy row, its keychain entry
// and its user-data-dir.

import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CookieImportPort } from "../src/batchPlan.ts";
import { planCreateFromCsv } from "../src/csvBatch.ts";
import { runItems, startCreateHarness, stubOrganisation, type CreateHarness } from "./support/createHarness.ts";

describe("Row all or nothing", () => {
  let core: CreateHarness;

  beforeEach(async () => {
    core = await startCreateHarness();
  });

  afterEach(async () => {
    await core.dispose();
  });

  async function userDataDirs(): Promise<string[]> {
    const root = join(core.dir, "user-data");
    return existsSync(root) ? readdir(root) : [];
  }

  it("leaves no profile, proxy row, secret or user-data-dir when the cookies step fails", async () => {
    const seen: Array<{ profileId: string; dirExists: boolean; credentialRef: string | null }> = [];
    const cookies: CookieImportPort = {
      async importCookiesFile(profileId) {
        const profile = await core.ctx.profiles.get(profileId);
        const row = core.db.prepare("SELECT credential_ref FROM proxies").get() as { credential_ref: string | null } | undefined;
        seen.push({ profileId, dirExists: existsSync(profile!.userDataDir), credentialRef: row?.credential_ref ?? null });
        throw new Error("the cookies file is not valid JSON");
      },
    };
    const csv = "name,group,proxy,cookies_file\nCookie-1,Shop US,socks5://cu:cp@203.0.113.7:1080,/tmp/cookies.json\n";

    const outcomes = await runItems(await planCreateFromCsv(core.deps({ cookies }), { csv }));

    expect(outcomes[0]).toBeInstanceOf(Error);
    expect((outcomes[0] as Error).message).toContain("not valid JSON");
    expect(seen).toHaveLength(1);
    expect(seen[0]!.dirExists).toBe(true);
    expect(seen[0]!.credentialRef).not.toBeNull();
    expect(await core.api.listProfiles()).toEqual([]);
    expect(core.db.prepare("SELECT COUNT(*) AS count FROM proxies").get()).toEqual({ count: 0 });
    expect(await core.keychain.get(seen[0]!.credentialRef!)).toBeNull();
    expect(await userDataDirs()).toEqual([]);
  });

  it("removes the profile when the start pages step fails, and keeps the rows that succeed", async () => {
    const organisation = stubOrganisation();
    organisation.writeStartPages = async () => {
      throw new Error("start page refused");
    };
    const csv = "name,start_pages,tags\nKeep,,shop|US\nDrop,https://example.com,\nKeep-2,,us\n";

    const outcomes = await runItems(await planCreateFromCsv(core.deps({ organisation }), { csv }));

    expect(outcomes.map((outcome) => outcome instanceof Error)).toEqual([false, true, false]);
    const profiles = await core.api.listProfiles();
    expect(profiles.map((profile) => profile.name).sort()).toEqual(["Keep", "Keep-2"]);
    expect(await userDataDirs()).toHaveLength(2);
    // "US" and "us" are one tag, created once.
    const tagIds = organisation.assigned.map(([tagId]) => tagId);
    expect(tagIds).toEqual(["tag-1", "tag-2", "tag-2"]);
  });

  it("takes the region from the proxy for a row with a proxy, also when the row names a locale", async () => {
    const csv = "name,proxy,locale\nRegion-Proxy,socks5://203.0.113.7:1080,de-DE\nRegion-Locale,,de-DE\n";
    const outcomes = await runItems(await planCreateFromCsv(core.deps(), { csv }));
    const options = await Promise.all(
      outcomes.map(async (outcome) => (await core.api.getProfile((outcome as { resultProfileId: string }).resultProfileId)).options),
    );
    expect(options.map(({ locale, regionSource }) => ({ locale, regionSource }))).toEqual([
      { locale: "de-DE", regionSource: "proxy" },
      { locale: "de-DE", regionSource: "locale" },
    ]);
  });

  it("writes the start pages and reports a created profile as its result", async () => {
    const organisation = stubOrganisation();
    const csv = "name,start_pages\nPages,https://example.com | https://example.org\n";
    const [outcome] = await runItems(await planCreateFromCsv(core.deps({ organisation }), { csv }));
    const id = (outcome as { resultProfileId: string }).resultProfileId;
    expect(organisation.pages.get(id)).toEqual(["https://example.com", "https://example.org"]);
    expect((await core.api.getProfile(id)).name).toBe("Pages");
  });
});
