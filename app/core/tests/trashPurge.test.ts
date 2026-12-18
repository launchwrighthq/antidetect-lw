// The Auto-purge check of organisation spec 3.3: with retention 1 day a profile
// trashed two days ago loses its folder and row, two passes started together
// purge it once, and retention 0 purges nothing. Also the retention setting.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SqliteProfileStore, type Db, type ProfileStore } from "@antidetect/profiles";
import { createInMemoryKeychain } from "@antidetect/proxy";
import { resolveConfig, settingsDefaults } from "../src/config.ts";
import { ProxyStore } from "../src/proxyStore.ts";
import { SettingsStore } from "../src/settingsStore.ts";
import { runPurgePass, startTrashPurge, type TrashPurgeDeps } from "../src/trashPurge.ts";

const NOW = new Date("2026-11-23T12:00:00.000Z");
const TWO_DAYS_AGO = "2026-11-21T11:00:00.000Z";
const AN_HOUR_AGO = "2026-11-23T11:00:00.000Z";

describe("trash auto-purge", () => {
  let dir: string;
  let dbPath: string;
  let handles: Db[];

  // One replica: its own connection to the shared app database.
  function replica(): TrashPurgeDeps & { profiles: SqliteProfileStore; settings: SettingsStore } {
    const db = openDatabase(dbPath);
    handles.push(db);
    return {
      profiles: new SqliteProfileStore({ db, dataRoot: dir }),
      proxyStore: new ProxyStore(db, createInMemoryKeychain()),
      proxyLeases: { forget: async () => {} },
      proxyRuleRecords: { removeAll: async () => {}, forgetLeases: async () => {} },
      settings: new SettingsStore(db, resolveConfig({ dataDir: dir }), settingsDefaults),
      sessions: {
        stop: async () => {},
        whileIdle: async (_profileId, work) => {
          await work();
          return true;
        },
      },
    };
  }

  async function trashed(store: ProfileStore, deletedAt: string): Promise<{ id: string; folder: string }> {
    const profile = await store.create({ name: "old", deviceProfileId: "dev-1" });
    await store.setDeletedAt(profile.id, deletedAt);
    return { id: profile.id, folder: profile.userDataDir };
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-purge-"));
    dbPath = join(dir, "app.db");
    handles = [];
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const db of handles) db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("purges a profile trashed two days ago at retention 1 and keeps a recent one and a live one", async () => {
    const deps = replica();
    deps.settings.update({ trashRetentionDays: 1 });
    const old = await trashed(deps.profiles, TWO_DAYS_AGO);
    const recent = await trashed(deps.profiles, AN_HOUR_AGO);
    const live = await deps.profiles.create({ name: "live", deviceProfileId: "dev-1" });

    const result = await runPurgePass(deps, NOW);

    expect(result).toEqual({ claimed: true, purged: [old.id] });
    expect(await deps.profiles.get(old.id)).toBeNull();
    await expect(stat(old.folder)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await deps.profiles.get(recent.id)).not.toBeNull();
    expect(await deps.profiles.get(live.id)).not.toBeNull();
  });

  it("purges each profile once when two replicas start a pass together", async () => {
    const first = replica();
    const second = replica();
    first.settings.update({ trashRetentionDays: 1 });
    const old = [await trashed(first.profiles, TWO_DAYS_AGO), await trashed(first.profiles, TWO_DAYS_AGO)];
    const removals: string[] = [];
    for (const deps of [first, second]) {
      const remove = deps.profiles.remove.bind(deps.profiles);
      deps.profiles.remove = async (id) => {
        removals.push(id);
        await remove(id);
      };
    }

    const results = await Promise.all([runPurgePass(first, NOW), runPurgePass(second, NOW)]);

    expect(results.map((result) => result.claimed).sort()).toEqual([false, true]);
    expect(removals.sort()).toEqual(old.map((profile) => profile.id).sort());
    expect(await first.profiles.list({ trashed: true })).toEqual([]);
  });

  it("lets the next hourly pass claim again after 50 minutes", async () => {
    const deps = replica();
    deps.settings.update({ trashRetentionDays: 1 });
    expect((await runPurgePass(deps, NOW)).claimed).toBe(true);
    expect((await runPurgePass(deps, new Date(NOW.getTime() + 49 * 60_000))).claimed).toBe(false);
    expect((await runPurgePass(deps, new Date(NOW.getTime() + 60 * 60_000))).claimed).toBe(true);
  });

  it("purges nothing at retention 0", async () => {
    const deps = replica();
    deps.settings.update({ trashRetentionDays: 0 });
    const old = await trashed(deps.profiles, "2020-01-01T00:00:00.000Z");
    expect(await runPurgePass(deps, NOW)).toEqual({ claimed: false, purged: [] });
    expect(await deps.profiles.get(old.id)).not.toBeNull();
  });

  it("logs a failed purge with the id and the folder and retries it on the next pass", async () => {
    const deps = replica();
    deps.settings.update({ trashRetentionDays: 1 });
    const old = await trashed(deps.profiles, TWO_DAYS_AGO);
    const remove = deps.profiles.remove.bind(deps.profiles);
    deps.profiles.remove = async () => {
      throw new Error("disk is read-only");
    };
    const log = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    expect((await runPurgePass(deps, NOW)).purged).toEqual([]);
    const line = log.mock.calls.map(([text]) => String(text)).join("");
    expect(line).toContain(old.id);
    expect(line).toContain(old.folder);
    expect(line).toContain("disk is read-only");

    deps.profiles.remove = remove;
    expect((await runPurgePass(deps, new Date(NOW.getTime() + 60 * 60_000))).purged).toEqual([old.id]);
  });

  it("runs a pass at start and stops after the pass in flight", async () => {
    const deps = replica();
    deps.settings.update({ trashRetentionDays: 1 });
    const old = await trashed(deps.profiles, "2026-01-01T00:00:00.000Z");
    const handle = startTrashPurge(deps);
    await handle.stop();
    expect(await deps.profiles.get(old.id)).toBeNull();
  });
});

describe("trashRetentionDays setting", () => {
  let dir: string;
  let db: Db;
  let settings: SettingsStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-retention-"));
    db = openDatabase(join(dir, "app.db"));
    settings = new SettingsStore(db, resolveConfig({ dataDir: dir }), settingsDefaults);
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("defaults to 30 and stores an integer from 0 to 365", () => {
    expect(settings.get().trashRetentionDays).toBe(30);
    expect(settings.update({ trashRetentionDays: 365 }).trashRetentionDays).toBe(365);
    expect(settings.update({ trashRetentionDays: 0 }).trashRetentionDays).toBe(0);
    expect(settings.trashRetentionDays()).toBe(0);
  });

  it("refuses a value out of range or not an integer with invalid_setting", () => {
    for (const value of [-1, 366, 1.5, Number.NaN]) {
      expect(() => settings.update({ trashRetentionDays: value })).toThrow(
        expect.objectContaining({ statusCode: 422, code: "invalid_setting" }),
      );
    }
    expect(settings.trashRetentionDays()).toBe(30);
  });
});
