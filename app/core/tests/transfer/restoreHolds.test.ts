// The lease settings of a provider account and the address holds of a profile across a
// backup and a restore. The settings travel with the account row, the holds of the profile
// proxy and of each rule travel under Include proxy secrets, and a copy gets no hold.

import { createReadStream } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { Db } from "@antidetect/profiles";
import { readPolicy } from "../../src/proxySourceConfig.ts";
import { RESTORE_STEPS } from "../../src/transfer/restoreTypes.ts";
import { closeDataDirs, openDataDir, PASSPHRASE, seedProfile, seedRules, writeArchive, type DataDir } from "./restoreFixtures.ts";

afterEach(closeDataDirs);

const TEAM_B_SOURCE = { provider: "webshare" as const, account: "team-b", country: "US", policy: readPolicy(undefined) };
const PROFILE_CLAIM = "2026-12-01T08:00:00.000Z";
const RULE_CLAIM = "2026-12-02T09:00:00.000Z";

function addAccount(db: Db, settings: boolean): void {
  db.prepare("INSERT INTO proxy_accounts (id, provider, slug, label, created_at) VALUES ('account-team-b', 'webshare', 'team-b', 'Team B', ?)").run(
    new Date().toISOString(),
  );
  if (!settings) return;
  db.prepare("INSERT INTO proxy_account_settings (provider, slug, assignment, max_per_address, on_fault, launch_recovery) VALUES ('webshare', 'team-b', 'unique', 2, NULL, 0)").run();
}

function settingsRows(db: Db): unknown[] {
  return db.prepare("SELECT provider, slug, assignment, max_per_address, on_fault, launch_recovery FROM proxy_account_settings ORDER BY slug").all();
}

function holds(db: Db, profileId: string): unknown[] {
  return db.prepare("SELECT rule_id, host, port, claimed_at FROM proxy_address_holds WHERE profile_id = ? ORDER BY rule_id").all(profileId);
}

// A profile on team-b with a hold of its own proxy and a hold of its leased rule.
async function heldProfile(dir: DataDir): Promise<{ id: string; leased: string }> {
  addAccount(dir.db, true);
  const profile = await seedProfile(dir, { proxy: { source: "provider", config: TEAM_B_SOURCE } });
  const { leased } = await seedRules(dir, profile.id);
  const insert = dir.db.prepare("INSERT OR REPLACE INTO proxy_address_holds (profile_id, rule_id, host, port, claimed_at) VALUES (?, ?, ?, ?, ?)");
  insert.run(profile.id, "", "198.51.100.20", 6020, PROFILE_CLAIM);
  insert.run(profile.id, leased, "198.51.100.21", 6021, RULE_CLAIM);
  return { id: profile.id, leased };
}

function expectedHolds(leased: string): unknown[] {
  return [
    { rule_id: "", host: "198.51.100.20", port: 6020, claimed_at: PROFILE_CLAIM },
    { rule_id: leased, host: "198.51.100.21", port: 6021, claimed_at: RULE_CLAIM },
  ];
}

describe("account settings and address holds across a backup and a restore", () => {
  it("carries the settings row of an added account and the holds to a core without them", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const { id, leased } = await heldProfile(source);

    await target.restoreService().restore(createReadStream(await writeArchive(source, id)), { passphrase: PASSPHRASE }, undefined, "file");

    expect(settingsRows(target.db)).toEqual([{ provider: "webshare", slug: "team-b", assignment: "unique", max_per_address: 2, on_fault: null, launch_recovery: 0 }]);
    expect(holds(target.db, id)).toEqual(expectedHolds(leased));
    expect(target.db.prepare("SELECT 1 FROM proxy_leases WHERE profile_id = ?").all(id)).toEqual([]);
  });

  it("carries the Default account settings to a core without them, and keeps a target's own", async () => {
    const source = await openDataDir();
    const defaultSource = { provider: "webshare" as const, country: "US", policy: readPolicy(undefined) };
    source.db.prepare("INSERT INTO proxy_account_settings (provider, slug, assignment, max_per_address, on_fault) VALUES ('webshare', 'default', 'unique', 1, NULL)").run();
    const profile = await seedProfile(source, { proxy: { source: "provider", config: defaultSource } });
    const path = await writeArchive(source, profile.id);

    const fresh = await openDataDir();
    await fresh.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file");
    expect(settingsRows(fresh.db)).toEqual([{ provider: "webshare", slug: "default", assignment: "unique", max_per_address: 1, on_fault: null, launch_recovery: null }]);
    expect(fresh.db.prepare("SELECT 1 FROM proxy_accounts").all()).toEqual([]);

    const own = await openDataDir();
    own.db.prepare("INSERT INTO proxy_account_settings (provider, slug, assignment, max_per_address, on_fault) VALUES ('webshare', 'default', 'random', 3, 'next')").run();
    await own.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file");
    expect(settingsRows(own.db)).toEqual([{ provider: "webshare", slug: "default", assignment: "random", max_per_address: 3, on_fault: "next", launch_recovery: null }]);
  });

  it("puts the holds back on a Replace, keeps the target's settings, and gives a copy no hold", async () => {
    const dir = await openDataDir();
    const { id, leased } = await heldProfile(dir);
    const path = await writeArchive(dir, id);
    dir.db.prepare("UPDATE proxy_account_settings SET max_per_address = 5 WHERE slug = 'team-b'").run();
    dir.db.prepare("DELETE FROM proxy_address_holds WHERE profile_id = ?").run(id);

    await dir.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, "replace", "file");
    expect(holds(dir.db, id)).toEqual(expectedHolds(leased));
    expect(settingsRows(dir.db)).toMatchObject([{ slug: "team-b", max_per_address: 5 }]);

    const copy = await dir.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, "copy", "file");
    expect(copy.restoredId).not.toBe(id);
    expect(holds(dir.db, copy.restoredId)).toEqual([]);
    expect(holds(dir.db, id)).toEqual(expectedHolds(leased));
  });

  it("carries no hold and no settings without Include proxy secrets", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const { id } = await heldProfile(source);
    const path = await writeArchive(source, id, {
      includeSecrets: false,
      edit: (manifest) => {
        expect(manifest.proxy?.hold).toBeUndefined();
        expect(manifest.proxyRules?.every((rule) => rule.proxy.hold === undefined)).toBe(true);
      },
    });
    await target.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file");
    expect(settingsRows(target.db)).toEqual([]);
    expect(holds(target.db, id)).toEqual([]);
  });

  it("removes the settings row of a created account when a later step fails", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const { id } = await heldProfile(source);
    const step = RESTORE_STEPS[RESTORE_STEPS.length - 1]!;
    await expect(
      target.restoreService({ failAt: step }).restore(createReadStream(await writeArchive(source, id)), { passphrase: PASSPHRASE }, undefined, "file"),
    ).rejects.toThrow(`fault injected at restore step ${step}`);
    expect(settingsRows(target.db)).toEqual([]);
    expect(holds(target.db, id)).toEqual([]);
  });

  it("refuses an archive whose account settings break the table rules", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const { id } = await heldProfile(source);
    const path = await writeArchive(source, id, {
      edit: (manifest) => {
        manifest.proxy!.account!.settings = { assignment: "unique", maxProfilesPerAddress: 0, onFault: null };
      },
    });
    await expect(target.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file")).rejects.toMatchObject({
      code: "archive_damaged",
    });
  });
});
