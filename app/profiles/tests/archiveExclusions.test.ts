import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  EXCLUSION_RULES,
  excludedBy,
  extractProfileArchive,
  listKeptFiles,
  writeProfileArchive,
  type ArchiveKey,
} from "../src/index.ts";

let tmp: string;
const backup: ArchiveKey = { kind: "backup", key: randomBytes(32) };

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "profiles-exclusions-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

async function put(root: string, rel: string, body: Buffer | string, mtimeMs = 1_700_000_000_250): Promise<void> {
  const path = join(root, rel);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, body);
  await utimes(path, new Date(mtimeMs), new Date(mtimeMs));
}

const GPU = ["GPUCache", "ShaderCache", "GrShaderCache", "GraphiteDawnCache", "DawnGraphiteCache", "DawnWebGPUCache"];

const LEFT_OUT = [
  "Default/Cache/Cache_Data/data_0",
  "Default/Code Cache/js/index",
  ...GPU.map((name) => `${name}/data_1`),
  ...GPU.map((name) => `Default/${name}/data_1`),
  "Crashpad/settings.dat",
  "BrowserMetrics/BrowserMetrics-1.pma",
  "BrowserMetrics-spare.pma",
  "SingletonSocket",
  "SingletonCookie",
  "Dictionaries/en-US-10-1.bdic",
  "antidetect-fonts/readme",
  "fonts.conf",
  "antidetect-font-set.json",
  "antidetect-fontconfig-cache/cache-1",
  "proxy-routes.json",
];

const KEPT = [
  "Default/Local Storage/leveldb/000003.log",
  "Default/IndexedDB/https_example.com_0.indexeddb.leveldb/CURRENT",
  "Default/Service Worker/CacheStorage/abc/index",
  "Default/Service Worker/Database/MANIFEST-000001",
  "Default/History",
  "Default/Bookmarks",
  "Default/Extensions/abcdefgh/1.0/manifest.json",
  "Default/Local Extension Settings/abcdefgh/000003.log",
  "Default/Cookies",
  "Default/Preferences",
  "Default/Sessions/Session_1",
  "Local State",
];

describe("left-out rules (D4)", () => {
  it("names a rule for each left-out path and none for a kept path", () => {
    expect(excludedBy("Default/Cache/Cache_Data/data_0")).toBe("Default/Cache");
    expect(excludedBy("Default/Code Cache")).toBe("Default/Code Cache");
    expect(excludedBy("Default/GPUCache/data_1")).toBe("GPUCache");
    expect(excludedBy("BrowserMetrics-spare.pma")).toBe("BrowserMetrics*");
    expect(excludedBy("SingletonLock")).toBe("SingletonLock");
    for (const path of KEPT) expect(excludedBy(path)).toBeNull();
    expect(excludedBy("Default/Service Worker/CacheStorage/abc")).toBeNull();
    expect(excludedBy("Cache/x")).toBeNull();
    expect(new Set(EXCLUSION_RULES.map((rule) => rule.id)).size).toBe(EXCLUSION_RULES.length);
  });

  it("exports no left-out path and restores every kept file byte-equal with its mtime", async () => {
    const userData = join(tmp, "ud");
    for (const path of LEFT_OUT) await put(userData, path, randomBytes(64));
    await symlink("host-12345", join(userData, "SingletonLock"));
    await symlink("/etc/hostname", join(userData, "Default", "a-link"));
    let mtime = 1_700_000_000_001;
    for (const path of KEPT) await put(userData, path, randomBytes(200), (mtime += 1_111));

    const kept = await listKeptFiles(userData);
    expect(kept.files.map((file) => file.path).sort()).toEqual([...KEPT].sort());
    expect(kept.totalFileSize).toBe(KEPT.length * 200);
    expect(kept.appliedRules).toEqual(EXCLUSION_RULES.map((rule) => rule.id));

    const dest = join(tmp, "p.adbackup");
    await writeProfileArchive({ manifest: { appliedRules: kept.appliedRules }, secrets: null, cookies: [], userDataDir: userData, kept }, backup, dest);
    const staging = join(tmp, "staging");
    const result = await extractProfileArchive(createReadStream(dest), () => backup, staging);

    expect(result.fileCount).toBe(KEPT.length);
    expect((await listKeptFiles(staging)).files.map((file) => file.path).sort()).toEqual([...KEPT].sort());
    for (const path of LEFT_OUT) await expect(stat(join(staging, path))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(join(staging, "SingletonLock"))).rejects.toMatchObject({ code: "ENOENT" });
    for (const file of kept.files) {
      expect((await readFile(join(staging, file.path))).equals(await readFile(join(userData, file.path)))).toBe(true);
      expect(Math.round((await stat(join(staging, file.path))).mtimeMs)).toBe(Math.round(file.mtimeMs));
    }
  });

  it("lists only the rules a profile hit", async () => {
    const userData = join(tmp, "ud");
    await put(userData, "Default/Cache/x", "1");
    await put(userData, "Default/History", "2");
    expect((await listKeptFiles(userData)).appliedRules).toEqual(["Default/Cache"]);
  });
});
