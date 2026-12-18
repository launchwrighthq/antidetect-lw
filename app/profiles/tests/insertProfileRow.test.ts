import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insertProfileRow, openDatabase, SqliteProfileStore, type BrowserProfile, type Db } from "../src/index.ts";

let tmp: string;
let db: Db;
let store: SqliteProfileStore;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "profiles-insert-"));
  db = openDatabase(join(tmp, "app.db"));
  store = new SqliteProfileStore({ db, dataRoot: tmp });
});

afterEach(async () => {
  db.close();
  await rm(tmp, { recursive: true, force: true });
});

const archived: BrowserProfile = {
  id: "00000000-0000-4000-8000-000000000002",
  name: "Restored",
  color: "#aa3366",
  notes: "from a backup",
  status: "active",
  deviceProfileId: "dev-77",
  userDataDir: "/data/user-data/00000000-0000-4000-8000-000000000002",
  seeds: { canvas: "c".repeat(32), audio: "a".repeat(32), webgl: "w".repeat(32), rects: "r".repeat(32) },
  timezoneOverride: "Europe/Berlin",
  geoOverride: { lat: 52.5, lon: 13.4 },
  createdAt: "2026-10-01T10:00:00.000Z",
  lastLaunchedAt: "2026-11-20T08:30:00.000Z",
  lastProxyCheckAt: "2026-11-20T08:29:00.000Z",
  lastSelfTestScore: 97,
};

describe("insertProfileRow", () => {
  it("writes the given id, seeds and timestamps inside a transaction", async () => {
    db.transaction(() => insertProfileRow(db, archived))();
    expect(await store.get(archived.id)).toEqual({ ...archived, tags: [] });
  });

  it("gives a status this install does not have the status at position 0", async () => {
    insertProfileRow(db, { ...archived, status: "status-from-another-install" });
    expect((await store.get(archived.id))!.status).toBe("new");
  });

  it("writes a live row for an archived profile that was in the trash", async () => {
    insertProfileRow(db, { ...archived, deletedAt: "2026-11-21T00:00:00.000Z" });
    expect((await store.get(archived.id))!.deletedAt).toBeUndefined();
  });

  it("rolls back with the transaction", async () => {
    const restore = db.transaction(() => {
      insertProfileRow(db, archived);
      throw new Error("a later restore step failed");
    });
    expect(() => restore()).toThrow(/later restore step/);
    expect(await store.get(archived.id)).toBeNull();
  });

  it("refuses a taken id", () => {
    insertProfileRow(db, archived);
    expect(() => insertProfileRow(db, archived)).toThrow(/UNIQUE/);
  });

  it("backs create and clone, which keep fresh seeds and no history", async () => {
    const created = await store.create({ name: "a", deviceProfileId: "dev-1", ephemeral: true });
    expect(created.ephemeral).toBe(true);
    await store.update(created.id, { lastLaunchedAt: "2026-11-21T00:00:00.000Z", lastSelfTestScore: 50 });
    const clone = await store.clone(created.id);
    expect(clone.ephemeral).toBeUndefined();
    expect(clone.lastLaunchedAt).toBeUndefined();
    expect(clone.lastSelfTestScore).toBeUndefined();
    expect(clone.seeds).not.toEqual(created.seeds);
    expect(clone.deviceProfileId).toBe("dev-1");
  });
});
