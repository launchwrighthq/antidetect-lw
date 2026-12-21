// The atomic restore (profile-backup-transfer spec 2.12, D11, D2). A fault at each
// step leaves no profile row, no user-data-dir, no secret and no pending import,
// and a failed Replace keeps the old profile whole. A damaged or foreign file
// answers its 422 code and writes nothing.

import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DeviceConfig } from "@antidetect/contracts";
import { deviceCatalog } from "../../src/hardwarePresets.ts";
import { RESTORE_STEPS } from "../../src/transfer/restoreTypes.ts";
import {
  addLibraryExtension,
  closeDataDirs,
  listFiles,
  openDataDir,
  PASSPHRASE,
  PROXY_PASSWORD,
  seedProfile,
  seedRules,
  writeArchive,
  type DataDir,
} from "./restoreFixtures.ts";

afterEach(closeDataDirs);

// Every table a restore writes, and every table whose rows the foreign key
// cascade removes with a profile row.
const TABLES = [
  "profiles",
  "profile_options",
  "self_test_results",
  "groups",
  "proxies",
  "proxy_scripts",
  "transferred_devices",
  "cookie_imports",
  "proxy_leases",
  "proxy_lease_events",
  "proxy_rules",
  "proxy_rule_domains",
  "proxy_accounts",
  "proxy_account_settings",
  "proxy_address_holds",
  "tags",
  "profile_tags",
  "warmup_plans",
  "warmup_sessions",
  "warmup_events",
  "team_profiles",
  "extensions",
  "group_extensions",
  "all_profile_extensions",
  "profile_extensions",
  "solver_events",
  "running_profiles",
  "restore_set",
];

async function filesUnder(folder: string): Promise<Record<string, string>> {
  return readdir(folder).then(() => listFiles(folder), () => ({}));
}

async function state(dir: DataDir): Promise<unknown> {
  const tables = Object.fromEntries(TABLES.map((table) => [table, dir.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
  const files = await filesUnder(join(dir.root, "user-data"));
  const extensions = await filesUnder(join(dir.root, "extensions"));
  return { tables, files, extensions, keychain: Object.fromEntries(dir.keychain.values) };
}

// One row in each table that hangs off the profile by a foreign key and that the
// archive does not carry.
function seedCascadeRows(dir: DataDir, profileId: string): void {
  const at = "2026-11-22T13:00:00.000Z";
  dir.db.prepare("INSERT INTO tags (id, name, color, created_at) VALUES ('tag-1', 'Shops', '#00aa00', ?)").run(at);
  dir.db.prepare("INSERT INTO profile_tags (profile_id, tag_id) VALUES (?, 'tag-1')").run(profileId);
  dir.db
    .prepare("INSERT INTO warmup_plans (id, created_at, state, settings_json, site_list_ids_json, profile_ids_json) VALUES ('plan-1', ?, 'running', '{}', '[]', ?)")
    .run(at, JSON.stringify([profileId]));
  dir.db
    .prepare(
      "INSERT INTO warmup_sessions (id, plan_id, profile_id, day, state, due_at, window_end_at, budget_ms) VALUES ('session-1', 'plan-1', ?, 1, 'done', ?, ?, 60000)",
    )
    .run(profileId, at, at);
  dir.db
    .prepare("INSERT INTO warmup_events (plan_id, session_id, profile_id, at, kind, host) VALUES ('plan-1', 'session-1', ?, ?, 'visit', 'site.example')")
    .run(profileId, at);
  dir.db
    .prepare(
      `INSERT INTO team_profiles (profile_id, team_group_id, local_rev, record_version, key_version, highest_head_rev, highest_record_version, sync_state)
       VALUES (?, 'team-group-1', 3, 2, 1, 3, 2, 'synced')`,
    )
    .run(profileId);
  dir.db
    .prepare(
      "INSERT INTO solver_events (profile_id, tab_id, at, host, kind, solver_id, attempt, outcome, duration_ms) VALUES (?, 't1', ?, 'site.example', 'turnstile', 'builtin', 1, 'solved', 900)",
    )
    .run(profileId, at);
}

const carriedConfig: DeviceConfig = structuredClone(deviceCatalog.find((device) => device.complete)!.deviceConfig);

// large: a file of random bytes, so the archive holds several chunks and a damaged
// byte lands past chunk 0, which a wrong key also fails.
async function sourceArchive(large = false): Promise<{ profileId: string; path: string }> {
  const source = await openDataDir({ extraDevices: { "carried-device": carriedConfig } });
  const profile = await seedProfile(source, {
    deviceId: "carried-device",
    group: { name: "Fault group", color: "#123456" },
    proxy: { type: "HTTP", host: "f.example", port: 8080, username: "u", password: PROXY_PASSWORD },
  });
  await addLibraryExtension(source, { state: { profile, state: "on" } });
  await addLibraryExtension(source, { toGroupOf: profile });
  await seedRules(source, profile.id);
  if (large) await writeFile(join(profile.userDataDir, "Default", "large.bin"), randomBytes(3 * 1024 * 1024));
  return { profileId: profile.id, path: await writeArchive(source, profile.id) };
}

describe("a fault during a restore", () => {
  it.each(RESTORE_STEPS)("at step %s leaves no row, no folder, no secret and no pending import", async (step) => {
    const { profileId, path } = await sourceArchive();
    const target = await openDataDir();
    const before = await state(target);
    const service = target.restoreService({ failAt: step });
    await expect(service.restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file")).rejects.toThrow(
      `fault injected at restore step ${step}`,
    );
    expect(await state(target)).toEqual(before);
    expect(target.db.prepare("SELECT state FROM transfer_jobs WHERE profile_id = ?").all(profileId)).toEqual([{ state: "failed" }]);
    await expect(target.sessions.launch(profileId)).rejects.toThrow(/no profile/);
  });

  it.each(RESTORE_STEPS)("at step %s of a Replace keeps the old profile whole", async (step) => {
    const dir = await openDataDir({ extraDevices: { "carried-device": carriedConfig } });
    const profile = await seedProfile(dir, { proxy: { type: "HTTP", host: "old.example", port: 8080, username: "u", password: PROXY_PASSWORD } });
    await addLibraryExtension(dir, { state: { profile, state: "on" } });
    await seedRules(dir, profile.id);
    const path = await writeArchive(dir, profile.id);
    await addLibraryExtension(dir, { state: { profile, state: "on" } });
    seedCascadeRows(dir, profile.id);
    await dir.profiles.update(profile.id, { name: "Changed after export" });
    await writeFile(join(profile.userDataDir, "Default", "Preferences"), "changed");
    const before = await state(dir);

    const service = dir.restoreService({ failAt: step });
    await expect(service.restore(createReadStream(path), { passphrase: PASSPHRASE }, "replace", "file")).rejects.toThrow(
      `fault injected at restore step ${step}`,
    );
    expect(await state(dir)).toEqual(before);
    expect(await readFile(join(profile.userDataDir, "Default", "Preferences"), "utf8")).toBe("changed");
  });
});

describe("the fault state", () => {
  it("covers every table with a foreign key to profiles", async () => {
    const dir = await openDataDir();
    const tables = dir.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>;
    const children = tables
      .map(({ name }) => name)
      .filter((name) => (dir.db.prepare(`PRAGMA foreign_key_list(${name})`).all() as Array<{ table: string }>).some((fk) => fk.table === "profiles"));
    expect(children.length).toBeGreaterThan(8);
    expect(children.filter((name) => !TABLES.includes(name))).toEqual([]);
  });
});

describe("a damaged or foreign file", () => {
  async function refusedWith(bytes: Buffer, code: string): Promise<void> {
    const target = await openDataDir();
    const before = await state(target);
    const file = join(target.root, "input.adprofile");
    await writeFile(file, bytes);
    await expect(target.restoreService().restore(createReadStream(file), { passphrase: PASSPHRASE }, undefined, "file")).rejects.toMatchObject({
      statusCode: 422,
      code,
    });
    await mkdir(join(target.root, "user-data"), { recursive: true });
    expect(await readdir(join(target.root, "user-data"))).toEqual([]);
    expect(await state(target)).toEqual({ ...(before as object), files: {}, extensions: {} });
  }

  it("answers archive_damaged for a changed byte in the middle", async () => {
    const { path } = await sourceArchive(true);
    const bytes = await readFile(path);
    bytes[Math.floor(bytes.length / 2)]! ^= 0xff;
    await refusedWith(bytes, "archive_damaged");
  });

  it("answers archive_damaged for a file cut before the last chunk", async () => {
    const { path } = await sourceArchive(true);
    const bytes = await readFile(path);
    await refusedWith(bytes.subarray(0, bytes.length - 100), "archive_damaged");
  });

  it("answers not_a_profile_file for another file", async () => {
    await refusedWith(Buffer.from("PK\u0003\u0004 a zip file, not a profile"), "not_a_profile_file");
  });

  it("answers wrong_passphrase for a wrong passphrase", async () => {
    const { path } = await sourceArchive();
    const target = await openDataDir();
    await expect(target.restoreService().restore(createReadStream(path), { passphrase: "not the passphrase" }, undefined, "file")).rejects.toMatchObject({
      statusCode: 422,
      code: "wrong_passphrase",
    });
    expect(target.db.prepare("SELECT COUNT(*) AS count FROM profiles").get()).toEqual({ count: 0 });
  });
});
