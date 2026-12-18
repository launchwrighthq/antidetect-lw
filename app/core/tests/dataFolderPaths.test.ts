// The app.db paths after the data folder move (public open-source spec 2.3, R3), under a temp HOME.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SqliteProfileStore } from "@antidetect/profiles";
import { DATA_FOLDER_NAME, moveOldDataFolder, OLD_DATA_FOLDER_NAME } from "../src/dataFolderMove.ts";
import { repointDataFolderPaths } from "../src/dataFolderPaths.ts";

let home: string;
let oldDir: string;
let newDir: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "antidetect-home-test-"));
  oldDir = join(home, OLD_DATA_FOLDER_NAME);
  newDir = join(home, DATA_FOLDER_NAME);
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

function setting(db: ReturnType<typeof openDatabase>, key: string, value: string): void {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(key, value);
}

describe("repointDataFolderPaths", () => {
  it("points every profile, backup and folder setting at the moved folder", async () => {
    await mkdir(oldDir);
    const db = openDatabase(join(oldDir, "app.db"));
    const profiles = new SqliteProfileStore({ db, dataRoot: oldDir });
    const first = await profiles.create({ name: "first", deviceProfileId: "dev-1" });
    const second = await profiles.create({ name: "second", deviceProfileId: "dev-2" });
    setting(db, "backupFolder", join(oldDir, "backups"));
    setting(db, "exportFolder", join(home, `${OLD_DATA_FOLDER_NAME}-exports`));
    db.prepare(
      "INSERT INTO profile_backups (id, profile_id, profile_name, path, size, kind, key_id, created_at, manifest_json) VALUES ('b1', ?, 'first', ?, 1, 'manual', 'k', 't', '{}')",
    ).run(first.id, join(oldDir, "backups", first.id, "a.adbackup"));
    db.close();

    await moveOldDataFolder(home, () => undefined);
    expect(repointDataFolderPaths(newDir, oldDir)).toBe(4);

    const moved = openDatabase(join(newDir, "app.db"));
    const store = new SqliteProfileStore({ db: moved, dataRoot: newDir });
    for (const profile of [first, second]) {
      const userDataDir = (await store.get(profile.id))!.userDataDir;
      expect(userDataDir).toBe(join(newDir, "user-data", profile.id));
      expect((await stat(userDataDir)).isDirectory()).toBe(true);
    }
    const value = (key: string) => (moved.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string }).value;
    expect(value("backupFolder")).toBe(join(newDir, "backups"));
    expect(value("exportFolder")).toBe(join(home, `${OLD_DATA_FOLDER_NAME}-exports`));
    expect(moved.prepare("SELECT path FROM profile_backups").pluck().get()).toBe(join(newDir, "backups", first.id, "a.adbackup"));
    moved.close();

    expect(repointDataFolderPaths(newDir, oldDir)).toBe(0);
  });

  it("changes nothing in a data folder with no app.db", () => {
    expect(repointDataFolderPaths(newDir, oldDir)).toBe(0);
  });
});
