// Profile data moves forward only (engine-version-updates D13, 2.9): the data
// version guard, the snapshot without the cache folders, the restore swap and
// the 30-day prune. Every folder is a temporary one.

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertForward,
  compareChromeVersions,
  pruneSnapshots,
  readLastVersion,
  readSnapshot,
  restoreSnapshot,
  takeSnapshot,
  type InstalledEngine,
} from "../src/index.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

let dir: string;
let dataRoot: string;
let userDataDir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-snapshot-"));
  dataRoot = join(dir, "data");
  userDataDir = join(dataRoot, "profiles", "p1");
  await mkdir(join(userDataDir, "Default", "Cache", "Cache_Data"), { recursive: true });
  await mkdir(join(userDataDir, "Default", "Code Cache", "js"), { recursive: true });
  await mkdir(join(userDataDir, "GrShaderCache"), { recursive: true });
  await mkdir(join(userDataDir, "Default", "Extensions"), { recursive: true });
  await writeFile(join(userDataDir, "Last Version"), "141.0.7390.54");
  await writeFile(join(userDataDir, "Default", "Cookies"), "cookies", { mode: 0o600 });
  await writeFile(join(userDataDir, "Default", "Cache", "Cache_Data", "data_0"), "cache");
  await writeFile(join(userDataDir, "Default", "Extensions", "run.sh"), "#!/bin/sh", { mode: 0o750 });
  await symlink("host-1234", join(userDataDir, "SingletonLock"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function engine(version: string): InstalledEngine {
  return {
    version,
    major: Number(version.split(".")[0]),
    target: "fake",
    source: "store",
    path: null,
    folder: null,
    stableDate: null,
    nextStableDate: null,
    installedAt: new Date(0).toISOString(),
    condition: "ok",
    problem: null,
  };
}

describe("the data version guard", () => {
  it("reads Last Version and compares Chrome versions part by part", async () => {
    expect(await readLastVersion(userDataDir)).toBe("141.0.7390.54");
    expect(await readLastVersion(join(dir, "never-launched"))).toBeNull();
    expect(compareChromeVersions("141.0.7390.54", "141.0.7390.100")).toBeLessThan(0);
    expect(compareChromeVersions("152.0.7977.54", "141.0.7390.54")).toBeGreaterThan(0);
    expect(compareChromeVersions("152.0.7977.54", "152.0.7977.54")).toBe(0);
  });

  it("allows fresh data, a newer point and a newer major, and refuses an older engine", () => {
    expect(assertForward(null, engine("141.0.7390.54"))).toBe("fresh");
    expect(assertForward("141.0.7390.54", engine("141.0.7390.60"))).toBe("same");
    expect(assertForward("141.0.7390.54", engine("152.0.7977.54"))).toBe("upgrade");
    expect(() => assertForward("152.0.7977.54", engine("141.0.7390.54"))).toThrow(
      expect.objectContaining({
        statusCode: 409,
        code: "engine_downgrade",
        fields: { dataVersion: "152.0.7977.54", engineVersion: "141.0.7390.54" },
      }),
    );
  });

  it("names a Last Version file that holds no version", async () => {
    await writeFile(join(userDataDir, "Last Version"), "garbage");
    await expect(readLastVersion(userDataDir)).rejects.toThrow(/holds "garbage", which is not a Chrome version/);
  });
});

describe("the engine snapshot", () => {
  const now = new Date("2026-11-23T10:00:00.000Z");

  it("copies the data without the cache folders, keeps file modes and symlinks", async () => {
    const path = await takeSnapshot({ dataRoot, profileId: "p1", userDataDir, version: "141.0.7390.54", now });
    expect(path).toBe(join(dataRoot, "engine-snapshots", "p1", "141.0.7390.54"));
    expect(await readFile(join(path, "Default", "Cookies"), "utf8")).toBe("cookies");
    expect((await stat(join(path, "Default", "Cookies"))).mode & 0o777).toBe(0o600);
    expect((await stat(join(path, "Default", "Extensions", "run.sh"))).mode & 0o777).toBe(0o750);
    expect(existsSync(join(path, "Default", "Cache"))).toBe(false);
    expect(existsSync(join(path, "Default", "Code Cache"))).toBe(false);
    expect(existsSync(join(path, "GrShaderCache"))).toBe(false);
    expect((await readdir(path)).sort()).toEqual(["Default", "Last Version", "SingletonLock"]);
    expect(await readSnapshot(dataRoot, "p1")).toEqual({ version: "141.0.7390.54", takenAt: now.toISOString(), path });
    // The source is untouched.
    expect(existsSync(join(userDataDir, "Default", "Cache", "Cache_Data", "data_0"))).toBe(true);
  });

  it("keeps one snapshot per profile: a newer one replaces the older", async () => {
    await takeSnapshot({ dataRoot, profileId: "p1", userDataDir, version: "141.0.7390.54", now });
    await writeFile(join(userDataDir, "Last Version"), "152.0.7977.54");
    await takeSnapshot({ dataRoot, profileId: "p1", userDataDir, version: "152.0.7977.54", now });
    expect(await readdir(join(dataRoot, "engine-snapshots", "p1"))).toEqual(["152.0.7977.54"]);
  });

  it("fails with the path and the error when the copy fails, and leaves no partial copy", async () => {
    await expect(
      takeSnapshot({ dataRoot, profileId: "p1", userDataDir: join(dir, "missing"), version: "141.0.7390.54", now }),
    ).rejects.toThrow(/the engine snapshot of .*missing to .*141\.0\.7390\.54 failed: ENOENT/);
    expect(await readdir(join(dataRoot, "engine-snapshots", "p1"))).toEqual([]);
  });

  it("restores the snapshot and moves the current data to .replaced", async () => {
    const snapshot = await takeSnapshot({ dataRoot, profileId: "p1", userDataDir, version: "141.0.7390.54", now });
    await writeFile(join(userDataDir, "Last Version"), "152.0.7977.54");

    const restored = await restoreSnapshot({ dataRoot, profileId: "p1", userDataDir, now });

    expect(restored).toEqual({ version: "141.0.7390.54", major: 141, restoredFrom: snapshot, replacedPath: `${snapshot}.replaced` });
    expect(await readLastVersion(userDataDir)).toBe("141.0.7390.54");
    expect(await readFile(join(`${snapshot}.replaced`, "Last Version"), "utf8")).toBe("152.0.7977.54");
    expect(await readSnapshot(dataRoot, "p1")).toBeNull();
    await expect(restoreSnapshot({ dataRoot, profileId: "p1", userDataDir })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("prunes snapshots and .replaced copies older than 30 days at core start", async () => {
    const old = new Date(now.getTime() - 31 * DAY_MS);
    const snapshot = await takeSnapshot({ dataRoot, profileId: "p1", userDataDir, version: "141.0.7390.54", now: old });
    await restoreSnapshot({ dataRoot, profileId: "p1", userDataDir, now: old });
    await takeSnapshot({ dataRoot, profileId: "p2", userDataDir, version: "152.0.7977.54", now: new Date(now.getTime() - 29 * DAY_MS) });
    await utimes(`${snapshot}.replaced`, old, old);

    await pruneSnapshots(dataRoot, now);

    expect(existsSync(join(dataRoot, "engine-snapshots", "p1"))).toBe(false);
    expect(await readdir(join(dataRoot, "engine-snapshots", "p2"))).toEqual(["152.0.7977.54"]);
  });

  it("refuses a profile id that is not one folder name", async () => {
    await expect(takeSnapshot({ dataRoot, profileId: "../p1", userDataDir, version: "141.0.7390.54", now })).rejects.toThrow(
      /cannot name a snapshot folder/,
    );
  });
});
