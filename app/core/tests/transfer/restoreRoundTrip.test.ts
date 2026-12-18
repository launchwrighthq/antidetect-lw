// The round trip of profile-backup-transfer spec 3.3 (D4, D5, D8): a profile with
// files, options, a static proxy with its password and a group exports from one
// data folder and restores into a second. Every row field, every kept file and the
// secret match, and the left-out files stay out.

import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import {
  closeDataDirs,
  COOKIES,
  LEFT_OUT,
  listFiles,
  openDataDir,
  PASSPHRASE,
  pendingImports,
  profileRow,
  PROFILE_FILES,
  PROXY_PASSWORD,
  seedProfile,
  shareInstallId,
  SOURCE_OPTIONS,
  writeArchive,
} from "./restoreFixtures.ts";

afterEach(closeDataDirs);

const STATIC_PROXY = { type: "SOCKS5" as const, host: "192.0.2.7", port: 1080, username: "proxy-user", password: PROXY_PASSWORD };
const BOUND_FILES = ["Default/Network/Cookies", "Default/Network/Cookies-journal", "Default/Cookies", "Default/Login Data", "Default/Login Data For Account"];

describe("a restore into a second data folder", () => {
  it("keeps every row field, the options, the group, the proxy with its password and every kept file", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    shareInstallId(source, target);
    const profile = await seedProfile(source, { proxy: STATIC_PROXY, group: { name: "Shops", color: "#22aa22" } });
    const archive = await writeArchive(source, profile.id);

    const report = await target.restoreService().restore(createReadStream(archive), { passphrase: PASSPHRASE }, undefined, "file");

    expect(report.restoredId).toBe(profile.id);
    expect(report.otherInstall).toBe(false);
    const before = profileRow(source.db, profile.id)!;
    const after = profileRow(target.db, profile.id)!;
    const { group_id: groupBefore, proxy_id: proxyBefore, user_data_dir: dirBefore, ...restBefore } = before;
    const { group_id: groupAfter, proxy_id: proxyAfter, user_data_dir: dirAfter, ...restAfter } = after;
    expect(restAfter).toEqual(restBefore);
    expect(dirAfter).toBe(join(target.root, "user-data", profile.id));
    expect(dirBefore).not.toBe(dirAfter);
    expect(target.options.get(profile.id)).toEqual(SOURCE_OPTIONS);

    const group = target.db.prepare("SELECT name, color FROM groups WHERE id = ?").get(groupAfter as string);
    expect(group).toEqual({ name: "Shops", color: "#22aa22" });
    expect(groupAfter).not.toBe(groupBefore);

    expect(proxyAfter).not.toBe(proxyBefore);
    expect(await target.proxies.toProxyConfig(proxyAfter as string)).toEqual({
      type: "SOCKS5",
      host: "192.0.2.7",
      port: 1080,
      username: "proxy-user",
      password: PROXY_PASSWORD,
    });

    const sourceFiles = await listFiles(profile.userDataDir);
    const restoredFiles = await listFiles(dirAfter as string);
    for (const path of LEFT_OUT) delete sourceFiles[path];
    expect(restoredFiles).toEqual(sourceFiles);
    for (const path of LEFT_OUT) expect(restoredFiles[path]).toBeUndefined();
    for (const path of ["Default/Local Storage/leveldb/000003.log", "Default/IndexedDB/https_site.example_0.indexeddb.leveldb/000003.log", "Default/Service Worker/CacheStorage/abc/index", "Default/History", "Default/Bookmarks", "Default/Extensions/abcdefghijklmnop/1.0/manifest.json", "Default/Local Extension Settings/abcdefghijklmnop/000003.log"]) {
      expect(restoredFiles[path]).toBe(Buffer.from(PROFILE_FILES[path]!).toString("base64"));
    }
  });

  it("keeps the cookie and password files and the self-test history on the same install, and queues nothing", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    shareInstallId(source, target);
    const profile = await seedProfile(source);
    const report = await target.restoreService().restore(createReadStream(await writeArchive(source, profile.id)), { passphrase: PASSPHRASE }, undefined, "file");

    const restored = await listFiles(join(target.root, "user-data", profile.id));
    for (const path of BOUND_FILES) expect(restored[path]).toBe(Buffer.from(PROFILE_FILES[path]!).toString("base64"));
    expect(JSON.parse(Buffer.from(restored["Local State"]!, "base64").toString())).toHaveProperty("os_crypt");
    expect(report.cookiesQueued).toBe(0);
    expect(report.passwordsLeftBehind).toBe(0);
    expect(pendingImports(target.db, profile.id)).toEqual([]);
    expect((await target.profiles.get(profile.id))?.lastSelfTestScore).toBe(100);
    expect(target.db.prepare("SELECT site, verdict FROM self_test_results WHERE profile_id = ?").all(profile.id)).toEqual([
      { site: "local:config-consistency", verdict: "pass" },
    ]);
  });

  it("on another install drops the cookie and password files, removes os_crypt, queues every cookie and reports the passwords", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source);
    const report = await target.restoreService().restore(createReadStream(await writeArchive(source, profile.id)), { passphrase: PASSPHRASE }, undefined, "file");

    expect(report.otherInstall).toBe(true);
    const restored = await listFiles(join(target.root, "user-data", profile.id));
    for (const path of BOUND_FILES) expect(restored[path]).toBeUndefined();
    const localState = JSON.parse(Buffer.from(restored["Local State"]!, "base64").toString()) as Record<string, unknown>;
    expect(localState).not.toHaveProperty("os_crypt");
    expect(localState).toHaveProperty("browser");

    expect(report.cookiesQueued).toBe(COOKIES.length);
    expect(report.savedPasswordCount).toBe(2);
    expect(report.passwordsLeftBehind).toBe(2);
    const rows = pendingImports(target.db, profile.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: "pending", mode: "replace" });
    expect(JSON.parse(rows[0]!.counts_json)).toEqual({ accepted: COOKIES.length, skipped: 0 });
    expect(JSON.parse((await target.keychain.get(`cookie-import/${profile.id}`))!)).toEqual(COOKIES);

    expect((await target.profiles.get(profile.id))?.lastSelfTestScore).toBeUndefined();
    expect(target.db.prepare("SELECT 1 FROM self_test_results WHERE profile_id = ?").all(profile.id)).toEqual([]);
  });

  it("leaves no staging folder and no running job behind", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source);
    await target.restoreService().restore(createReadStream(await writeArchive(source, profile.id)), { passphrase: PASSPHRASE }, undefined, "file");
    const folders = Object.keys(await listFiles(join(target.root, "user-data"))).map((path) => path.split("/")[0]);
    expect(new Set(folders)).toEqual(new Set([profile.id]));
    expect(target.db.prepare("SELECT kind, state FROM transfer_jobs").all()).toEqual([{ kind: "restore", state: "done" }]);
  });
});

describe("a restore from a stream that cannot seek", () => {
  it("restores from small, slow pieces, as an upload arrives", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source);
    const large = randomBytes(2 * 1024 * 1024);
    await writeFile(join(profile.userDataDir, "Default", "large.bin"), large);
    const bytes = await readFile(await writeArchive(source, profile.id));
    const upload = Readable.from(
      (async function* () {
        for (let at = 0; at < bytes.length; at += 16 * 1024) {
          await sleep(at % (256 * 1024) === 0 ? 5 : 0);
          yield bytes.subarray(at, at + 16 * 1024);
        }
      })(),
      { objectMode: false },
    );
    const report = await target.restoreService().restore(upload, { passphrase: PASSPHRASE }, undefined, "file");
    expect(report.restoredId).toBe(profile.id);
    expect((await readFile(join(target.root, "user-data", profile.id, "Default", "large.bin"))).equals(large)).toBe(true);
  });
});
