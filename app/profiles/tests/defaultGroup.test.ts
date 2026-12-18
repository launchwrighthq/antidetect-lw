// The default group (default-group spec 3.3). A group can be the default, one at
// most, and a new profile with no chosen group joins it.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openDatabase, SqliteProfileStore, GroupNotFoundError, type Db } from "../src/index.ts";

let tmp: string;
let db: Db;
let store: SqliteProfileStore;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "default-group-test-"));
  db = openDatabase(join(tmp, "app.db"));
  store = new SqliteProfileStore({ db, dataRoot: tmp });
});

afterEach(async () => {
  db.close();
  await rm(tmp, { recursive: true, force: true });
});

describe("migration", () => {
  it("adds is_default to an old groups table and keeps its rows", async () => {
    db.close();
    const path = join(tmp, "old.db");
    const old = new Database(path);
    old.exec("CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, created_at TEXT NOT NULL)");
    old.prepare("INSERT INTO groups (id, name, color, created_at) VALUES ('g1', 'warming', NULL, '2026-11-01T00:00:00.000Z')").run();
    old.close();

    const migrated = openDatabase(path);
    const columns = (migrated.prepare("PRAGMA table_info(groups)").all() as { name: string }[]).map((row) => row.name);
    expect(columns).toContain("is_default");
    const row = migrated.prepare("SELECT name, is_default FROM groups WHERE id = 'g1'").get() as {
      name: string;
      is_default: number;
    };
    expect(row).toEqual({ name: "warming", is_default: 0 });
    const indexes = (migrated.prepare("PRAGMA index_list(groups)").all() as { name: string }[]).map((r) => r.name);
    expect(indexes).toContain("idx_groups_single_default");
    migrated.close();
  });
});

describe("marking the default", () => {
  it("holds one default at most: a second mark clears the first", async () => {
    const a = await store.createGroup({ name: "A" });
    const b = await store.createGroup({ name: "B" });
    await store.setGroupDefault(a.id, true);
    await store.setGroupDefault(b.id, true);
    const groups = await store.listGroups();
    expect(groups.find((g) => g.id === a.id)?.isDefault).toBe(false);
    expect(groups.find((g) => g.id === b.id)?.isDefault).toBe(true);
  });

  it("clears the default, leaving none", async () => {
    const a = await store.createGroup({ name: "A" });
    await store.setGroupDefault(a.id, true);
    const cleared = await store.setGroupDefault(a.id, false);
    expect(cleared.isDefault).toBe(false);
    expect((await store.listGroups()).every((g) => !g.isDefault)).toBe(true);
  });

  it("returns the record and reflects the flag", async () => {
    const a = await store.createGroup({ name: "A" });
    const marked = await store.setGroupDefault(a.id, true);
    expect(marked).toMatchObject({ id: a.id, name: "A", isDefault: true });
  });

  it("throws GroupNotFoundError on an unknown id, for set and for clear", async () => {
    await expect(store.setGroupDefault("missing", true)).rejects.toBeInstanceOf(GroupNotFoundError);
    await expect(store.setGroupDefault("missing", false)).rejects.toBeInstanceOf(GroupNotFoundError);
  });
});

describe("routing a new profile", () => {
  it("sends a profile with no chosen group to the default group", async () => {
    const g = await store.createGroup({ name: "Main" });
    await store.setGroupDefault(g.id, true);
    const profile = await store.create({ name: "p", deviceProfileId: "dev-1" });
    expect(profile.groupId).toBe(g.id);
  });

  it("keeps an explicit chosen group over the default", async () => {
    const g = await store.createGroup({ name: "Main" });
    const h = await store.createGroup({ name: "Side" });
    await store.setGroupDefault(g.id, true);
    const profile = await store.create({ name: "p", deviceProfileId: "dev-1", groupId: h.id });
    expect(profile.groupId).toBe(h.id);
  });

  it("gives no group when none is the default", async () => {
    const profile = await store.create({ name: "p", deviceProfileId: "dev-1" });
    expect(profile.groupId).toBeUndefined();
  });

  it("leaves an existing profile in place when a group becomes the default", async () => {
    const before = await store.create({ name: "early", deviceProfileId: "dev-1" });
    expect(before.groupId).toBeUndefined();
    const g = await store.createGroup({ name: "Main" });
    await store.setGroupDefault(g.id, true);
    expect((await store.get(before.id))?.groupId).toBeUndefined();
  });
});

describe("deleting the default group", () => {
  it("leaves no default, so a later profile gets no group", async () => {
    const g = await store.createGroup({ name: "Main" });
    await store.setGroupDefault(g.id, true);
    const grouped = await store.create({ name: "grouped", deviceProfileId: "dev-1" });
    expect(grouped.groupId).toBe(g.id);

    await store.removeGroup(g.id);
    expect((await store.get(grouped.id))?.groupId).toBeUndefined();
    const loose = await store.create({ name: "loose", deviceProfileId: "dev-1" });
    expect(loose.groupId).toBeUndefined();
  });
});
