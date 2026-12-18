// The checked copy of live-backup spec 2.3 (D2): quick_check on each SQLite
// copy, a new copy after a failed check or a locked file, at most 3 tries,
// and the left-out -shm, vanished and locked cookie and LOCK files.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { copyLiveProfile, LiveCopyLockedError, LiveCopyTornError } from "../../src/transfer/liveCopy.ts";
import { quickCheck } from "../../src/transfer/sqliteCheck.ts";

let root: string;
let source: string;
let staging: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "antidetect-live-copy-"));
  source = join(root, "profile");
  staging = join(root, "backups", ".staging", "job-1");
  await mkdir(join(source, "Default", "Cache"), { recursive: true });
  const db = new Database(join(source, "Default", "History"));
  db.exec("CREATE TABLE urls (url TEXT); INSERT INTO urls VALUES ('https://a.example/')");
  db.close();
  await writeFile(join(source, "Default", "Preferences"), "{}");
  await writeFile(join(source, "Default", "Cache", "data_0"), "cache");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function lockError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: resource busy or locked, copyfile`), { code });
}

// A copy that throws code for each source path that ends with one of lockedPaths.
function lockingCopy(code: string, lockedPaths: readonly string[], calls: string[] = []) {
  return async (from: string, to: string): Promise<void> => {
    const relative = from.slice(source.length + 1).replaceAll("\\", "/");
    calls.push(relative);
    if (lockedPaths.includes(relative)) throw lockError(code);
    await copyFile(from, to);
  };
}

describe("live copy", () => {
  it("copies again after 2 failed checks and keeps the 3rd copy", async () => {
    let calls = 0;
    await copyLiveProfile(source, staging, { retryMs: 0, check: () => (++calls < 3 ? "page 2: torn" : null) });
    expect(calls).toBe(3);
    expect((await readdir(join(staging, "Default"))).sort()).toEqual(["History", "Preferences"]);
    expect(quickCheck(join(staging, "Default", "History"))).toBeNull();
  });

  it("fails with live_copy_torn and the file after 3 failed checks, with no staging folder left", async () => {
    let calls = 0;
    const error = await copyLiveProfile(source, staging, {
      retryMs: 0,
      check: () => {
        calls += 1;
        return "page 2: torn";
      },
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LiveCopyTornError);
    expect((error as LiveCopyTornError).file).toBe("Default/History");
    expect((error as Error).message).toBe("live_copy_torn: Default/History failed the SQLite check 3 times (page 2: torn)");
    expect(calls).toBe(3);
    expect(existsSync(staging)).toBe(false);
  });

  it("leaves out a -shm file and checks no file that is not SQLite", async () => {
    await writeFile(join(source, "Default", "History-shm"), Buffer.alloc(32768));
    const checked: string[] = [];
    await copyLiveProfile(source, staging, { retryMs: 0, check: (path) => (checked.push(path), null) });
    expect(checked).toEqual([join(staging, "Default", "History")]);
    expect(existsSync(join(staging, "Default", "History-shm"))).toBe(false);
  });

  it.each(["EBUSY", "EPERM", "EACCES"])("leaves out a cookie jar and a LOCK file that the copy finds locked with %s", async (code) => {
    const locked = [
      "Default/Cookies",
      "Default/Cookies-journal",
      "Default/Network/Cookies",
      "Default/Network/Cookies-wal",
      "Default/Local Storage/leveldb/LOCK",
    ];
    await mkdir(join(source, "Default", "Network"), { recursive: true });
    await mkdir(join(source, "Default", "Local Storage", "leveldb"), { recursive: true });
    for (const file of locked) await writeFile(join(source, file), "held");
    const calls: string[] = [];
    await copyLiveProfile(source, staging, { retryMs: 0, copy: lockingCopy(code, locked, calls) });
    for (const file of locked) {
      expect(calls).toContain(file);
      expect(existsSync(join(staging, file))).toBe(false);
    }
    expect((await readdir(join(staging, "Default"))).sort()).toEqual(["History", "Local Storage", "Network", "Preferences"]);
  });

  it("copies again after 2 tries that find another file locked and keeps the 3rd copy", async () => {
    let historyCopies = 0;
    await copyLiveProfile(source, staging, {
      retryMs: 0,
      copy: async (from, to) => {
        if (from.endsWith("History") && ++historyCopies < 3) throw lockError("EBUSY");
        await copyFile(from, to);
      },
    });
    expect(historyCopies).toBe(3);
    expect(quickCheck(join(staging, "Default", "History"))).toBeNull();
  });

  it.each(["EBUSY", "EPERM", "EACCES"])("fails with live_copy_locked and the file after 3 tries that find it locked with %s", async (code) => {
    const calls: string[] = [];
    const error = await copyLiveProfile(source, staging, {
      retryMs: 0,
      copy: lockingCopy(code, ["Default/History"], calls),
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LiveCopyLockedError);
    expect((error as LiveCopyLockedError).file).toBe("Default/History");
    expect((error as Error).message).toMatch(/^live_copy_locked: Default\/History /);
    expect(calls.filter((file) => file === "Default/History")).toHaveLength(3);
    expect(existsSync(staging)).toBe(false);
  });

  it("fails at once on a copy error that is not a lock", async () => {
    const calls: string[] = [];
    const error = await copyLiveProfile(source, staging, {
      retryMs: 0,
      copy: lockingCopy("EIO", ["Default/History"], calls),
    }).catch((caught: unknown) => caught);
    expect((error as NodeJS.ErrnoException).code).toBe("EIO");
    expect(calls.filter((file) => file === "Default/History")).toHaveLength(1);
    expect(existsSync(staging)).toBe(false);
  });

  it("answers ok for a whole database and names the failure of a damaged one", async () => {
    expect(quickCheck(join(source, "Default", "History"))).toBeNull();
    const damaged = join(root, "damaged");
    await writeFile(damaged, Buffer.concat([Buffer.from("SQLite format 3\0", "latin1"), Buffer.alloc(4096, 0xab)]));
    expect(quickCheck(damaged)).toMatch(/not a database|malformed/);
  });
});
