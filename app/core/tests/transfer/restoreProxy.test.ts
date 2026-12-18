// The proxy of a restore (profile-backup-transfer spec 2.11, D10), one restore per
// source kind. The row comes back with a new id, a missing named secret is written,
// a target secret stays, a user script is reused or added, a built-in matches by
// id, and no lease travels.

import { createReadStream } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LEASE_POLICY } from "@antidetect/proxy";
import type { RestoreReport } from "../../src/transfer/restoreTypes.ts";
import type { Db } from "@antidetect/profiles";
import { closeDataDirs, openDataDir, PASSPHRASE, profileRow, PROXY_PASSWORD, seedProfile, writeArchive, type DataDir } from "./restoreFixtures.ts";

afterEach(closeDataDirs);

const GATEWAY_SCRIPT = `
var meta = { name: "Gateway mobile", upstreamHosts: ["gw.example"], secrets: ["gw.token"], params: { zone: "a" } };
function acquire(ctx, request) {
  return { type: "HTTP", host: "gw.example", port: 9000, username: "u", password: ctx.secret("gw.token"), country: request.country || "US" };
}
function FindProxyForURL(url, host) { return "PROXY UPSTREAM"; }
`;

async function restoreInto(source: DataDir, target: DataDir, profileId: string): Promise<RestoreReport> {
  const path = await writeArchive(source, profileId);
  return target.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file");
}

function proxyOf(dir: DataDir, profileId: string) {
  return dir.proxies.record(profileRow(dir.db, profileId)!.proxy_id as string)!;
}

function noLease(dir: DataDir, profileId: string): void {
  expect(dir.db.prepare("SELECT 1 FROM proxy_leases WHERE profile_id = ?").all(profileId)).toEqual([]);
  expect([...dir.keychain.values.keys()].some((key) => key.startsWith("proxy-lease/"))).toBe(false);
}

function addAccountRow(db: Db, slug: string, label: string): void {
  db.prepare("INSERT INTO proxy_accounts (id, provider, slug, label, created_at) VALUES (?, 'webshare', ?, ?, ?)").run(
    `account-${slug}-${label.length}`,
    slug,
    label,
    new Date().toISOString(),
  );
}

function accountRows(db: Db): Array<{ provider: string; slug: string; label: string }> {
  return db.prepare("SELECT provider, slug, label FROM proxy_accounts ORDER BY slug").all() as Array<{ provider: string; slug: string; label: string }>;
}

const TEAM_B_SOURCE = { provider: "webshare" as const, account: "team-b", country: "US", policy: { ...DEFAULT_LEASE_POLICY } };

describe("the provider account of a restore (proxy screen accounts R2)", () => {
  it("carries the account names and row with Include proxy secrets, and makes the row on a core without the slug", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    addAccountRow(source.db, "team-b", "Team B");
    const profile = await seedProfile(source, { proxy: { source: "provider", config: TEAM_B_SOURCE } });
    await source.keychain.set("proxy-secret/webshare.team-b.apiKey", "team-b-SECRET");
    await source.keychain.set("proxy-secret/webshare.apiKey", "default-SECRET");

    const report = await restoreInto(source, target, profile.id);

    expect(report.secretNames).toEqual(["webshare.team-b.apiKey"]);
    expect(report.secretsWritten).toEqual(["webshare.team-b.apiKey"]);
    expect(await target.keychain.get("proxy-secret/webshare.team-b.apiKey")).toBe("team-b-SECRET");
    expect(await target.keychain.get("proxy-secret/webshare.apiKey")).toBeNull();
    expect(accountRows(target.db)).toEqual([{ provider: "webshare", slug: "team-b", label: "Team B" }]);
    expect(proxyOf(target, profile.id).sourceConfig).toMatchObject({ provider: "webshare", account: "team-b" });
    noLease(target, profile.id);
  });

  it("keeps the target's own row of the slug, and carries no row without Include proxy secrets", async () => {
    const source = await openDataDir();
    addAccountRow(source.db, "team-b", "Team B");
    const profile = await seedProfile(source, { proxy: { source: "provider", config: TEAM_B_SOURCE } });

    const holder = await openDataDir();
    addAccountRow(holder.db, "team-b", "Our team");
    await restoreInto(source, holder, profile.id);
    expect(accountRows(holder.db)).toEqual([{ provider: "webshare", slug: "team-b", label: "Our team" }]);

    const bare = await openDataDir();
    const path = await writeArchive(source, profile.id, {
      includeSecrets: false,
      edit: (manifest) => expect(manifest.proxy?.account).toBeUndefined(),
    });
    await bare.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file");
    expect(accountRows(bare.db)).toEqual([]);
  });

  it("refuses an archive whose account row breaks the slug rule", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    addAccountRow(source.db, "team-b", "Team B");
    const profile = await seedProfile(source, { proxy: { source: "provider", config: TEAM_B_SOURCE } });
    const path = await writeArchive(source, profile.id, {
      edit: (manifest) => {
        manifest.proxy!.account = { provider: "webshare", slug: "default", label: "Team B" };
      },
    });
    await expect(target.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file")).rejects.toMatchObject({
      code: "archive_damaged",
    });
    expect(accountRows(target.db)).toEqual([]);
  });
});

describe("the proxy of a restore", () => {
  it("brings a static proxy back with a new id and its password, and no lease", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source, { proxy: { type: "HTTPS", host: "s.example", port: 443, username: "su", password: PROXY_PASSWORD } });
    await source.keychain.set(`proxy-lease/${profile.id}/password`, "lease-SECRET");
    await restoreInto(source, target, profile.id);
    const restored = proxyOf(target, profile.id);
    expect(restored).toMatchObject({ source: "static", type: "HTTPS", host: "s.example", port: 443, username: "su", credentialSet: true });
    expect(restored.id).not.toBe(profileRow(source.db, profile.id)!.proxy_id);
    expect(await target.keychain.get(`proxy/${restored.id}/password`)).toBe(PROXY_PASSWORD);
    noLease(target, profile.id);
  });

  it("writes a missing provider secret and keeps the target's own value", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const config = { provider: "iproyal" as const, country: "US", policy: { ...DEFAULT_LEASE_POLICY } };
    const profile = await seedProfile(source, { proxy: { source: "provider", config } });
    await source.keychain.set("proxy-secret/iproyal.username", "source-user");
    await source.keychain.set("proxy-secret/iproyal.password", "source-pass");
    await target.keychain.set("proxy-secret/iproyal.username", "target-user");

    const report = await restoreInto(source, target, profile.id);

    expect(report.secretNames.sort()).toEqual(["iproyal.password", "iproyal.username"]);
    expect(report.secretsWritten).toEqual(["iproyal.password"]);
    expect(report.secretsKept).toEqual(["iproyal.username"]);
    expect(await target.keychain.get("proxy-secret/iproyal.username")).toBe("target-user");
    expect(await target.keychain.get("proxy-secret/iproyal.password")).toBe("source-pass");
    expect(proxyOf(target, profile.id)).toMatchObject({ source: "provider", provider: "iproyal", sourceConfig: config });
    noLease(target, profile.id);
  });

  it("adds a user script the target lacks, under the same id", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const script = await source.scripts.create({ source: GATEWAY_SCRIPT });
    const profile = await seedProfile(source, { proxy: { source: "script", config: { scriptId: script.id, policy: { ...DEFAULT_LEASE_POLICY } } } });
    await source.keychain.set("proxy-secret/gw.token", "gw-SECRET");

    const report = await restoreInto(source, target, profile.id);

    expect(target.scripts.get(script.id)).toMatchObject({ name: "Gateway mobile", source: GATEWAY_SCRIPT, builtin: false });
    expect(proxyOf(target, profile.id).sourceConfig?.scriptId).toBe(script.id);
    expect(report.secretsWritten).toEqual(["gw.token"]);
    expect(report.proxy).toEqual({ source: "script", summary: "script Gateway mobile" });
    noLease(target, profile.id);
  });

  it("reuses a target script with the same id and source, and adds a renamed copy for another source", async () => {
    const source = await openDataDir();
    const script = await source.scripts.create({ source: GATEWAY_SCRIPT });
    const profile = await seedProfile(source, { proxy: { source: "script", config: { scriptId: script.id, policy: { ...DEFAULT_LEASE_POLICY } } } });
    const row = source.db.prepare("SELECT * FROM proxy_scripts WHERE id = ?").get(script.id) as Record<string, unknown>;
    const insert = "INSERT INTO proxy_scripts (id, name, source, meta_json, created_at, updated_at, builtin, version) VALUES (@id, @name, @source, @meta_json, @created_at, @updated_at, @builtin, @version)";

    const same = await openDataDir();
    same.db.prepare(insert).run(row);
    const scriptsBefore = same.scripts.list().length;
    await restoreInto(source, same, profile.id);
    expect(same.scripts.list()).toHaveLength(scriptsBefore);
    expect(proxyOf(same, profile.id).sourceConfig?.scriptId).toBe(script.id);

    const other = await openDataDir();
    other.db.prepare(insert).run({ ...row, source: `${GATEWAY_SCRIPT}\n// edited on the target` });
    await restoreInto(source, other, profile.id);
    const pointed = proxyOf(other, profile.id).sourceConfig!.scriptId!;
    expect(pointed).not.toBe(script.id);
    expect(other.scripts.get(pointed)).toMatchObject({ name: "Gateway mobile (restored)", source: GATEWAY_SCRIPT });
    expect(other.scripts.get(script.id).source).toContain("edited on the target");
  });

  it("matches a built-in script by id", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const builtinId = "builtin:iproyal-sticky-gated";
    const profile = await seedProfile(source, { proxy: { source: "script", config: { scriptId: builtinId, policy: { ...DEFAULT_LEASE_POLICY } } } });
    const scriptsBefore = target.scripts.list().length;
    const report = await restoreInto(source, target, profile.id);
    expect(target.scripts.list()).toHaveLength(scriptsBefore);
    expect(proxyOf(target, profile.id).sourceConfig?.scriptId).toBe(builtinId);
    expect(report.proxy?.summary).toBe("script IPRoyal sticky, gated (built-in)");
    noLease(target, profile.id);
  });

  it("writes no secret when the archive carries none", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source, { proxy: { type: "HTTP", host: "n.example", port: 80, username: "u", password: PROXY_PASSWORD } });
    const path = await writeArchive(source, profile.id, { includeSecrets: false });
    const report = await target.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file");
    expect(report.secretsWritten).toEqual([]);
    expect(proxyOf(target, profile.id).credentialSet).toBe(false);
    expect([...target.keychain.values.keys()].filter((key) => key.startsWith("proxy"))).toEqual([]);
  });
});
