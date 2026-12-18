import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SqliteProfileStore, ProfileNotFoundError, type Db } from "../src/index.ts";
import type { UpdateProfileInput } from "../src/index.ts";

let tmp: string;
let db: Db;
let store: SqliteProfileStore;

async function dirExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function insertProxy(id: string): void {
  db.prepare(
    "INSERT INTO proxies (id, type, host, port, created_at) VALUES (?, 'HTTP', '203.0.113.7', 8080, ?)",
  ).run(id, new Date().toISOString());
}

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "profiles-test-"));
  db = openDatabase(join(tmp, "app.db"));
  store = new SqliteProfileStore({ db, dataRoot: tmp });
});

afterEach(async () => {
  db.close();
  await rm(tmp, { recursive: true, force: true });
});

describe("create", () => {
  it("stores a new profile with fresh seeds and a user-data-dir", async () => {
    const profile = await store.create({ name: "Shopper-US-01", deviceProfileId: "dev-1" });
    expect(profile.id).toMatch(/[0-9a-f-]{36}/);
    expect(profile.name).toBe("Shopper-US-01");
    expect(profile.status).toBe("new");
    expect(profile.deviceProfileId).toBe("dev-1");
    expect(profile.seeds.canvas).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(Object.values(profile.seeds)).size).toBe(4);
    expect(await dirExists(profile.userDataDir)).toBe(true);
  });

  it("binds a proxy reference at creation", async () => {
    insertProxy("proxy-1");
    const profile = await store.create({
      name: "with-proxy",
      deviceProfileId: "dev-1",
      proxyId: "proxy-1",
    });
    expect(profile.proxyId).toBe("proxy-1");
  });

  it("gives two profiles different seeds", async () => {
    const a = await store.create({ name: "a", deviceProfileId: "dev-1" });
    const b = await store.create({ name: "b", deviceProfileId: "dev-1" });
    expect(a.seeds).not.toEqual(b.seeds);
    expect(a.userDataDir).not.toBe(b.userDataDir);
  });
});

describe("get", () => {
  it("reads a profile back", async () => {
    const created = await store.create({ name: "read-me", deviceProfileId: "dev-1" });
    const loaded = await store.get(created.id);
    expect(loaded).toEqual(created);
  });

  it("returns null for an unknown id", async () => {
    expect(await store.get("missing")).toBeNull();
  });
});

describe("list and filter", () => {
  it("lists every profile newest first", async () => {
    await store.create({ name: "one", deviceProfileId: "dev-1" });
    await store.create({ name: "two", deviceProfileId: "dev-1" });
    const all = await store.list();
    expect(all.map((p) => p.name)).toEqual(["two", "one"]);
  });

  it("filters by group", async () => {
    const group = await store.createGroup({ name: "warming" });
    await store.create({ name: "grouped", deviceProfileId: "dev-1", groupId: group.id });
    await store.create({ name: "loose", deviceProfileId: "dev-1" });
    const inGroup = await store.list({ groupId: group.id });
    expect(inGroup.map((p) => p.name)).toEqual(["grouped"]);
  });

  it("filters by status", async () => {
    const active = await store.create({ name: "active-one", deviceProfileId: "dev-1" });
    await store.update(active.id, { status: "active" });
    await store.create({ name: "new-one", deviceProfileId: "dev-1" });
    const hits = await store.list({ status: "active" });
    expect(hits.map((p) => p.name)).toEqual(["active-one"]);
  });

  it("filters by a name substring", async () => {
    await store.create({ name: "Pixel-7-UK", deviceProfileId: "dev-1" });
    await store.create({ name: "Win11-US", deviceProfileId: "dev-1" });
    const hits = await store.list({ search: "pixel" });
    expect(hits.map((p) => p.name)).toEqual(["Pixel-7-UK"]);
  });
});

describe("update", () => {
  it("changes mutable fields", async () => {
    const profile = await store.create({ name: "before", deviceProfileId: "dev-1" });
    const updated = await store.update(profile.id, { name: "after", status: "warming", notes: "note" });
    expect(updated.name).toBe("after");
    expect(updated.status).toBe("warming");
    expect(updated.notes).toBe("note");
  });

  it("sets and clears the geo override", async () => {
    const profile = await store.create({ name: "geo", deviceProfileId: "dev-1" });
    const withGeo = await store.update(profile.id, { geoOverride: { lat: 51.5, lon: -0.12 } });
    expect(withGeo.geoOverride).toEqual({ lat: 51.5, lon: -0.12 });
    const cleared = await store.update(profile.id, { geoOverride: null });
    expect(cleared.geoOverride).toBeUndefined();
  });

  it("keeps the device immutable", async () => {
    const profile = await store.create({ name: "fixed-device", deviceProfileId: "dev-1" });
    const patch = { name: "renamed", deviceProfileId: "dev-2" } as unknown as UpdateProfileInput;
    const updated = await store.update(profile.id, patch);
    expect(updated.deviceProfileId).toBe("dev-1");
  });

  it("throws for an unknown id", async () => {
    await expect(store.update("missing", { name: "x" })).rejects.toBeInstanceOf(ProfileNotFoundError);
  });
});

describe("clone", () => {
  it("copies the device and settings but issues fresh seeds and storage", async () => {
    const source = await store.create({ name: "origin", deviceProfileId: "dev-1", notes: "keep" });
    const clone = await store.clone(source.id);
    expect(clone.id).not.toBe(source.id);
    expect(clone.deviceProfileId).toBe(source.deviceProfileId);
    expect(clone.notes).toBe("keep");
    expect(clone.name).toBe("origin copy");
    expect(clone.status).toBe("new");
    expect(clone.userDataDir).not.toBe(source.userDataDir);
    expect(await dirExists(clone.userDataDir)).toBe(true);
  });

  it("gives the clone new canvas, audio and webgl seeds", async () => {
    const source = await store.create({ name: "origin", deviceProfileId: "dev-1" });
    const clone = await store.clone(source.id);
    expect(clone.seeds.canvas).not.toBe(source.seeds.canvas);
    expect(clone.seeds.audio).not.toBe(source.seeds.audio);
    expect(clone.seeds.webgl).not.toBe(source.seeds.webgl);
    expect(clone.seeds.rects).not.toBe(source.seeds.rects);
  });

  it("takes a name override", async () => {
    const source = await store.create({ name: "origin", deviceProfileId: "dev-1" });
    const clone = await store.clone(source.id, { name: "custom" });
    expect(clone.name).toBe("custom");
  });
});

describe("extension rows (profile-extensions R14)", () => {
  function insertExtension(id: string): void {
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO extensions (id, name, source, version, manifest_version, added_at, updated_at) VALUES (?, ?, 'folder', '1.0', 3, ?, ?)",
    ).run(id, id, now, now);
  }

  function rowsOf(profileId: string): unknown[] {
    return db
      .prepare(
        "SELECT extension_id, state, purge_pending, data_removed_at FROM profile_extensions WHERE profile_id = ? ORDER BY extension_id",
      )
      .all(profileId);
  }

  it("copies the on and off rows with no purge flag and no data record", async () => {
    insertExtension("a".repeat(32));
    insertExtension("b".repeat(32));
    insertExtension("c".repeat(32));
    const source = await store.create({ name: "origin", deviceProfileId: "dev-1" });
    const insert = db.prepare(
      "INSERT INTO profile_extensions (profile_id, extension_id, state, purge_pending, data_removed_at) VALUES (?, ?, ?, ?, ?)",
    );
    insert.run(source.id, "a".repeat(32), "on", 1, null);
    insert.run(source.id, "b".repeat(32), "off", 0, "2026-11-22T10:00:00.000Z");
    insert.run(source.id, "c".repeat(32), null, 1, null);

    const clone = await store.clone(source.id);
    expect(rowsOf(clone.id)).toEqual([
      { extension_id: "a".repeat(32), state: "on", purge_pending: 0, data_removed_at: null },
      { extension_id: "b".repeat(32), state: "off", purge_pending: 0, data_removed_at: null },
    ]);
    expect(rowsOf(source.id)).toHaveLength(3);
  });

  it("removes the rows of a deleted profile through the foreign key", async () => {
    insertExtension("a".repeat(32));
    const profile = await store.create({ name: "gone", deviceProfileId: "dev-1" });
    db.prepare("INSERT INTO profile_extensions (profile_id, extension_id, state) VALUES (?, ?, 'on')").run(
      profile.id,
      "a".repeat(32),
    );
    await store.remove(profile.id);
    expect(rowsOf(profile.id)).toEqual([]);
  });
});

describe("ephemeral", () => {
  it("marks an ephemeral profile and filters on the flag", async () => {
    const normal = await store.create({ name: "kept", deviceProfileId: "dev-1" });
    const ephemeral = await store.create({ name: "temp", deviceProfileId: "dev-1", ephemeral: true });
    expect(normal.ephemeral).toBeUndefined();
    expect(ephemeral.ephemeral).toBe(true);
    expect((await store.list({ ephemeral: true })).map((profile) => profile.id)).toEqual([ephemeral.id]);
    expect((await store.list({ ephemeral: false })).map((profile) => profile.id)).toEqual([normal.id]);
  });

  it("gives a clone of an ephemeral profile no ephemeral flag", async () => {
    const source = await store.create({ name: "temp", deviceProfileId: "dev-1", ephemeral: true });
    expect((await store.clone(source.id)).ephemeral).toBeUndefined();
  });
});

describe("remove", () => {
  it("deletes the row and the user-data-dir", async () => {
    const profile = await store.create({ name: "gone", deviceProfileId: "dev-1" });
    await store.remove(profile.id);
    expect(await store.get(profile.id)).toBeNull();
    expect(await dirExists(profile.userDataDir)).toBe(false);
  });

  it("throws for an unknown id", async () => {
    await expect(store.remove("missing")).rejects.toBeInstanceOf(ProfileNotFoundError);
  });
});

describe("groups", () => {
  it("creates and lists groups", async () => {
    await store.createGroup({ name: "warming", color: "#f90" });
    await store.createGroup({ name: "active" });
    const groups = await store.listGroups();
    expect(groups.map((g) => g.name)).toEqual(["active", "warming"]);
    expect(groups.find((g) => g.name === "warming")?.color).toBe("#f90");
  });

  it("clears the group reference when a group is removed", async () => {
    const group = await store.createGroup({ name: "temp" });
    const profile = await store.create({ name: "member", deviceProfileId: "dev-1", groupId: group.id });
    await store.removeGroup(group.id);
    const loaded = await store.get(profile.id);
    expect(loaded?.groupId).toBeUndefined();
  });
});

describe("trash state", () => {
  it("hides a trashed profile from list, lists it with trashed, and restores it", async () => {
    const live = await store.create({ name: "live", deviceProfileId: "dev-1" });
    const gone = await store.create({ name: "gone", deviceProfileId: "dev-1" });
    const trashed = await store.setDeletedAt(gone.id, "2026-11-20T10:00:00.000Z");
    expect(trashed.deletedAt).toBe("2026-11-20T10:00:00.000Z");
    expect((await store.list()).map((profile) => profile.id)).toEqual([live.id]);
    expect((await store.list({ trashed: true })).map((profile) => profile.id)).toEqual([gone.id]);
    expect((await store.get(gone.id))?.deletedAt).toBe("2026-11-20T10:00:00.000Z");
    expect(await dirExists(gone.userDataDir)).toBe(true);

    const restored = await store.setDeletedAt(gone.id, null);
    expect(restored.deletedAt).toBeUndefined();
    expect((await store.list()).map((profile) => profile.id).sort()).toEqual([live.id, gone.id].sort());
    await expect(store.setDeletedAt("missing", null)).rejects.toBeInstanceOf(ProfileNotFoundError);
  });

  it("clears the group of a trashed profile when the group is removed", async () => {
    const group = await store.createGroup({ name: "temp" });
    const profile = await store.create({ name: "member", deviceProfileId: "dev-1", groupId: group.id });
    await store.setDeletedAt(profile.id, new Date().toISOString());
    await store.removeGroup(group.id);
    expect((await store.get(profile.id))?.groupId).toBeUndefined();
  });

  it("gives a clone the position 0 status and leaves the old status column at its default", async () => {
    const source = await store.create({ name: "origin", deviceProfileId: "dev-1" });
    await store.update(source.id, { status: "active" });
    const clone = await store.clone(source.id);
    expect(clone.status).toBe("new");
    const raw = db.prepare("SELECT status, status_id FROM profiles WHERE id = ?").get(source.id);
    expect(raw).toEqual({ status: "new", status_id: "active" });
  });
});

describe("persistence", () => {
  it("reads tags, statuses, deleted_at and start_pages back after the database reopens", async () => {
    const tag = await store.createTag({ name: "ads", color: "#112233" });
    const banned = await store.createStatus({ name: "Banned", color: "#000000" });
    const profile = await store.create({ name: "kept", deviceProfileId: "dev-1", tagIds: [tag.id], status: banned.id });
    await store.setDeletedAt(profile.id, "2026-11-21T08:00:00.000Z");
    db.prepare("INSERT INTO profile_options (profile_id, start_pages) VALUES (?, ?)").run(
      profile.id,
      JSON.stringify(["https://example.com/"]),
    );
    db.close();

    db = openDatabase(join(tmp, "app.db"));
    store = new SqliteProfileStore({ db, dataRoot: tmp });
    const loaded = await store.get(profile.id);
    expect(loaded).toMatchObject({
      status: banned.id,
      deletedAt: "2026-11-21T08:00:00.000Z",
      tags: [{ id: tag.id, name: "ads", color: "#112233" }],
    });
    expect((await store.listStatuses()).at(-1)).toMatchObject({ id: banned.id, name: "Banned", position: 5 });
    const options = db.prepare("SELECT start_pages FROM profile_options WHERE profile_id = ?").get(profile.id);
    expect(options).toEqual({ start_pages: '["https://example.com/"]' });
  });
});
