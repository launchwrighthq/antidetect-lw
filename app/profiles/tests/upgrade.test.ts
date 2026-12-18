// The Upgrade check of organisation spec 3.3: a database that the core before that spec
// wrote opens, every profile keeps its status, the five seeds are listed, and a
// second open changes no row.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openDatabase, SEEDED_STATUSES, SqliteProfileStore } from "../src/index.ts";

const OLD_STATUSES = ["new", "warming", "active", "flagged", "retired"];

let dir: string;
let path: string;

async function writeOldDatabase(): Promise<void> {
  const schema = await readFile(new URL("./fixtures/app-schema-pre-organisation.sql", import.meta.url), "utf8");
  const old = new Database(path);
  old.exec(schema);
  const insert = old.prepare(
    `INSERT INTO profiles (id, name, status, device_profile_id, user_data_dir, seed_canvas, seed_audio,
     seed_webgl, seed_rects, created_at) VALUES (?, ?, ?, 'dev-1', ?, 'c', 'a', 'w', 'r', '2026-11-01T00:00:00.000Z')`,
  );
  for (const status of OLD_STATUSES) insert.run(`p-${status}`, `Profile ${status}`, status, join(dir, status));
  old.close();
}

function snapshot(file: string): unknown {
  const db = new Database(file, { readonly: true });
  try {
    return {
      profiles: db.prepare("SELECT * FROM profiles ORDER BY id").all(),
      statuses: db.prepare("SELECT * FROM profile_statuses ORDER BY position").all(),
      tags: db.prepare("SELECT * FROM tags").all(),
    };
  } finally {
    db.close();
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-upgrade-"));
  path = join(dir, "app.db");
  await writeOldDatabase();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("upgrade from the schema before organisation", () => {
  it("keeps every profile's status and lists the five seeded statuses", async () => {
    const db = openDatabase(path);
    const store = new SqliteProfileStore({ db, dataRoot: dir });
    for (const status of OLD_STATUSES) expect((await store.get(`p-${status}`))?.status).toBe(status);
    const statuses = await store.listStatuses();
    expect(statuses.map(({ id, name, color, position }) => ({ id, name, color, position }))).toEqual(
      SEEDED_STATUSES.map((status, position) => ({ ...status, position })),
    );
    expect(statuses.map((status) => status.count)).toEqual([1, 1, 1, 1, 1]);
    expect((await store.list()).map((profile) => profile.deletedAt)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    db.close();
  });

  it("creates the trash index and the new columns", () => {
    const db = openDatabase(path);
    const indexes = (db.prepare("PRAGMA index_list(profiles)").all() as { name: string }[]).map((row) => row.name);
    expect(indexes).toContain("idx_profiles_deleted");
    expect(indexes).toContain("idx_profiles_status_id");
    const optionColumns = (db.prepare("PRAGMA table_info(profile_options)").all() as { name: string }[]).map(
      (row) => row.name,
    );
    expect(optionColumns).toContain("start_pages");
    db.close();
  });

  it("changes no row on a second open", () => {
    openDatabase(path).close();
    const first = snapshot(path);
    openDatabase(path).close();
    expect(snapshot(path)).toEqual(first);
  });

  it("gives a profile created after the upgrade the position 0 status", async () => {
    const db = openDatabase(path);
    const store = new SqliteProfileStore({ db, dataRoot: dir });
    await store.reorderStatuses(["warming", "new", "active", "flagged", "retired"]);
    const created = await store.create({ name: "fresh", deviceProfileId: "dev-1" });
    expect(created.status).toBe("warming");
    db.close();
  });
});
