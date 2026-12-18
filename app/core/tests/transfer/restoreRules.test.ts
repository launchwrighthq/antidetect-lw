// The proxy rules in an archive (tab-and-domain-proxy spec 2.8, R6): both kinds travel with
// their ids, the secrets follow the switch of the profile proxy, and no lease travels.

import { createReadStream } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { ProxyRuleStore } from "../../src/proxyRules/ruleStore.ts";
import { closeDataDirs, openDataDir, PASSPHRASE, seedProfile, seedRules, writeArchive, type DataDir } from "./restoreFixtures.ts";

afterEach(closeDataDirs);

async function rulesOf(dir: DataDir, profileId: string) {
  const rules = new ProxyRuleStore(dir.db).list(profileId);
  return Promise.all(rules.map(async ({ id, kind, domains, proxyId }) => ({ id, kind, domains, proxy: await dir.proxies.storedInput(proxyId) })));
}

// The keychain without the cookies that a restore on another install queues.
function secrets(dir: DataDir): Array<[string, string]> {
  return [...dir.keychain.values].filter(([key]) => key.startsWith("proxy"));
}

function restore(dir: DataDir, path: string, onClash?: "replace" | "copy") {
  return dir.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, onClash, "file");
}

describe("the proxy rules of a restored profile", () => {
  it("come back with their ids, domains, proxies and passwords, and with no lease", async () => {
    const source = await openDataDir();
    const profile = await seedProfile(source);
    await seedRules(source, profile.id);
    const target = await openDataDir();
    await restore(target, await writeArchive(source, profile.id));

    expect(await rulesOf(target, profile.id)).toEqual(await rulesOf(source, profile.id));
    expect(target.db.prepare("SELECT * FROM proxy_leases").all()).toEqual([]);
    expect(secrets(target).map(([, value]) => value).sort()).toEqual(["domain.example-password", "tab.example-password"]);
  });

  it("come back with no password when the archive has no proxy secrets", async () => {
    const source = await openDataDir();
    const profile = await seedProfile(source);
    const { tab } = await seedRules(source, profile.id);
    const target = await openDataDir();
    await restore(target, await writeArchive(source, profile.id, { includeSecrets: false }));

    const restored = (await rulesOf(target, profile.id)).find((rule) => rule.id === tab)!;
    expect(restored.proxy).toEqual({ type: "HTTP", host: "tab.example", port: 8080, username: "rule-user" });
    expect(secrets(target)).toEqual([]);
  });

  it("keep their ids in a copy beside the original, because the tabs of the copy name them", async () => {
    const dir = await openDataDir();
    const profile = await seedProfile(dir);
    await seedRules(dir, profile.id);
    const report = await restore(dir, await writeArchive(dir, profile.id), "copy");

    expect(report.restoredId).not.toBe(profile.id);
    expect(await rulesOf(dir, report.restoredId)).toEqual(await rulesOf(dir, profile.id));
    const proxyIds = dir.db.prepare("SELECT proxy_id FROM proxy_rules").pluck().all();
    expect(new Set(proxyIds).size).toBe(6);
  });

  it("replace the rules of the old profile, whose proxies, leases and passwords go", async () => {
    const dir = await openDataDir();
    const profile = await seedProfile(dir);
    const path = await writeArchive(dir, profile.id);
    await seedRules(dir, profile.id);
    await restore(dir, path, "replace");

    for (const table of ["proxy_rules", "proxy_rule_domains", "proxies", "proxy_leases"]) {
      expect([table, dir.db.prepare(`SELECT * FROM ${table}`).all()]).toEqual([table, []]);
    }
    expect(secrets(dir)).toEqual([]);
  });

  it("are none for an archive from before the rules", async () => {
    const source = await openDataDir();
    const profile = await seedProfile(source);
    const target = await openDataDir();
    await restore(target, await writeArchive(source, profile.id, { edit: (manifest) => delete manifest.proxyRules }));
    expect(await rulesOf(target, profile.id)).toEqual([]);
  });

  it("refuse an archive whose rules do not fit the tables", async () => {
    const source = await openDataDir();
    const profile = await seedProfile(source);
    await seedRules(source, profile.id);
    const target = await openDataDir();
    const path = await writeArchive(source, profile.id, { edit: (manifest) => (manifest.proxyRules![0]!.domains = ["Shop.Example.com:80"]) });
    await expect(restore(target, path)).rejects.toMatchObject({ statusCode: 422, code: "archive_damaged" });
    expect(target.db.prepare("SELECT * FROM profiles").all()).toEqual([]);
  });
});
