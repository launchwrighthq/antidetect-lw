// The install id, the backup settings and the export destination
// (profile-backup-transfer spec 2.6, 2.14, 2.15).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "@antidetect/profiles";
import { HttpError } from "../../src/errors.ts";
import { resolveConfig, SettingsStore, settingsDefaults } from "../../src/index.ts";
import { defaultExportFolder, exportFileName, parseXdgDownloadDir } from "../../src/transfer/exportFolder.ts";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-settings-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function openStore(): { store: SettingsStore; close: () => void } {
  const db = openDatabase(join(dir, "app.db"));
  return { store: new SettingsStore(db, resolveConfig({ dataDir: dir }), settingsDefaults), close: () => db.close() };
}

function invalid(run: () => unknown): HttpError {
  let caught: unknown = null;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(HttpError);
  expect((caught as HttpError).statusCode).toBe(422);
  expect((caught as HttpError).code).toBe("invalid_setting");
  return caught as HttpError;
}

describe("backup settings", () => {
  it("defaults to off, every 24 hours, keep 7, <dataDir>/backups and the Downloads folder", () => {
    const { store, close } = openStore();
    const settings = store.get();
    expect(settings).toMatchObject({
      backupsEnabled: false,
      backupIntervalHours: 24,
      backupKeep: 7,
      backupFolder: join(dir, "backups"),
      exportFolder: defaultExportFolder(),
    });
    expect(store.backupSettings()).toEqual({
      backupsEnabled: false,
      backupIntervalHours: 24,
      backupKeep: 7,
      backupFolder: join(dir, "backups"),
      exportFolder: defaultExportFolder(),
    });
    close();
  });

  it("stores valid values and refuses each invalid one with invalid_setting", () => {
    const { store, close } = openStore();
    const saved = store.update({ backupsEnabled: true, backupIntervalHours: 6, backupKeep: 50, backupFolder: "/srv/b", exportFolder: "/srv/e" });
    expect(saved).toMatchObject({ backupsEnabled: true, backupIntervalHours: 6, backupKeep: 50, backupFolder: "/srv/b", exportFolder: "/srv/e" });

    invalid(() => store.update({ backupIntervalHours: 8 as never }));
    invalid(() => store.update({ backupKeep: 0 }));
    invalid(() => store.update({ backupKeep: 51 }));
    invalid(() => store.update({ backupKeep: 2.5 }));
    invalid(() => store.update({ backupFolder: "relative/folder" }));
    invalid(() => store.update({ exportFolder: "" }));
    invalid(() => store.update({ backupsEnabled: "yes" as never }));
    // A refused patch writes none of its fields.
    invalid(() => store.update({ freshnessWindowDays: 3, backupKeep: 0 }));
    expect(store.get()).toMatchObject({ backupIntervalHours: 6, backupKeep: 50, freshnessWindowDays: 90 });
    close();
  });

  it("makes the install id once, and a second store on the same database reads the same id", () => {
    const first = openStore();
    const second = openStore();
    const id = first.store.installId();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(second.store.installId()).toBe(id);
    expect(first.store.installId()).toBe(id);
    first.close();
    second.close();
  });
});

describe("export destination", () => {
  it("reads XDG_DOWNLOAD_DIR from user-dirs.dirs on Linux, else ~/Downloads", async () => {
    const home = join(dir, "home");
    await mkdir(join(home, ".config"), { recursive: true });
    expect(defaultExportFolder({ home, platform: "linux", env: {} })).toBe(join(home, "Downloads"));
    await writeFile(join(home, ".config", "user-dirs.dirs"), 'XDG_DESKTOP_DIR="$HOME/Desktop"\nXDG_DOWNLOAD_DIR="$HOME/Telechargements"\n');
    expect(defaultExportFolder({ home, platform: "linux", env: {} })).toBe(join(home, "Telechargements"));
    expect(defaultExportFolder({ home, platform: "win32", env: {} })).toBe(join(home, "Downloads"));
    expect(defaultExportFolder({ home, platform: "darwin", env: {} })).toBe(join(home, "Downloads"));
    expect(parseXdgDownloadDir('XDG_DOWNLOAD_DIR="Downloads"', home)).toBeNull();
    expect(parseXdgDownloadDir('XDG_DOWNLOAD_DIR="/data/dl"', home)).toBe("/data/dl");
  });

  it("names an export by the profile name and date, then -2, -3 for a taken name", async () => {
    const date = new Date(2026, 10, 23, 15, 0, 0);
    expect(exportFileName("Shop Account 1", date, dir)).toBe("shop-account-1-2026-11-23.adprofile");
    await writeFile(join(dir, "shop-account-1-2026-11-23.adprofile"), "");
    expect(exportFileName("Shop Account 1", date, dir)).toBe("shop-account-1-2026-11-23-2.adprofile");
    await writeFile(join(dir, "shop-account-1-2026-11-23-2.adprofile.partial"), "");
    expect(exportFileName("Shop Account 1", date, dir)).toBe("shop-account-1-2026-11-23-3.adprofile");
    expect(exportFileName("a/b\\c:d", date, dir)).toBe("a-b-c-d-2026-11-23.adprofile");
    expect(exportFileName("  ", date, dir)).toBe("profile-2026-11-23.adprofile");
  });
});
