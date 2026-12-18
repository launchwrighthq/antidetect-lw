import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import {
  ARCHIVE_FORMAT_VERSION,
  backupKeyId,
  extractProfileArchive,
  listKeptFiles,
  listTreeFiles,
  MANIFEST_MAX_BYTES,
  MIN_PASSPHRASE_LENGTH,
  readArchiveHeader,
  writeProfileArchive,
  type ArchiveKey,
} from "../src/index.ts";
import { ChunkDecryptor } from "../src/archive/chunkCipher.ts";
import { keyCheckOf } from "../src/crypto.ts";
import { HEADER_LENGTH, parseHeader } from "../src/archive/header.ts";
import { ByteReader, readBody, readTarEntries } from "../src/archive/tarReader.ts";

let tmp: string;
const backupKey = randomBytes(32);
const backup: ArchiveKey = { kind: "backup", key: backupKey };

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "profiles-archive-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

async function put(root: string, rel: string, body: Buffer | string, mtimeMs?: number): Promise<void> {
  const path = join(root, rel);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, body);
  if (mtimeMs !== undefined) await utimes(path, new Date(mtimeMs), new Date(mtimeMs));
}

// Decrypt with the backup key and list the tar entry names in order.
async function entryNames(archive: string): Promise<string[]> {
  const bytes = await readFile(archive);
  const header = parseHeader(bytes.subarray(0, HEADER_LENGTH));
  const plain = Readable.from([bytes.subarray(HEADER_LENGTH)]).pipe(new ChunkDecryptor(header, backupKey)).pipe(createGunzip());
  const tar = new ByteReader(plain[Symbol.asyncIterator]());
  const names: string[] = [];
  for await (const entry of readTarEntries(tar)) {
    names.push(entry.path);
    for await (const piece of readBody(tar, entry)) void piece;
  }
  return names;
}

const manifest = { formatVersion: 2, profile: { id: "p1", name: "Shop" } };

describe("archive format 2", () => {
  it("writes the plain header with the backup key id and the key check", async () => {
    const userData = join(tmp, "ud");
    await put(userData, "Default/Preferences", "{}");
    const dest = join(tmp, "a.adbackup");
    await writeProfileArchive({ manifest, secrets: null, cookies: [], userDataDir: userData }, backup, dest);

    const head = (await readFile(dest)).subarray(0, HEADER_LENGTH);
    expect(head.subarray(0, 8).toString("ascii")).toBe("ADVPPROF");
    expect(head.readUInt16BE(8)).toBe(ARCHIVE_FORMAT_VERSION);
    expect(head[10]).toBe(2);
    expect([...head.subarray(11, 14)]).toEqual([0, 0, 0]);
    expect(head.subarray(30, 38).equals(backupKeyId(backupKey))).toBe(true);
    expect(head.subarray(45, 61).equals(keyCheckOf(backupKey, head.subarray(14, 30)))).toBe(true);
    const header = await readArchiveHeader(createReadStream(dest));
    expect(header).toEqual({ formatVersion: 3, keyKind: "backup", keyId: backupKeyId(backupKey) });
  });

  it("puts manifest.json first and checksums.json last (D1)", async () => {
    const userData = join(tmp, "ud");
    await put(userData, "Default/Preferences", "{}");
    await put(userData, "Local State", "{}");
    const dest = join(tmp, "a.adbackup");
    await writeProfileArchive(
      { manifest, secrets: { proxyPassword: "pw" }, cookies: [{ name: "a" }], userDataDir: userData },
      backup,
      dest,
    );

    expect(await entryNames(dest)).toEqual([
      "manifest.json",
      "secrets.json",
      "cookies.json",
      "user-data/Default/Preferences",
      "user-data/Local State",
      "checksums.json",
    ]);
  });

  it("carries extension version folders after the user data, and extracts them only when asked", async () => {
    const userData = join(tmp, "ud");
    const library = join(tmp, "library", "abcdefghijklmnopabcdefghijklmnop", "1.2.0");
    await put(userData, "Local State", "{}");
    await put(library, "manifest.json", '{"version":"1.2.0"}');
    await put(library, "js/background.js", "run()");
    const dest = join(tmp, "a.adbackup");
    const tree = { prefix: "abcdefghijklmnopabcdefghijklmnop/1.2.0", dir: library, files: await listTreeFiles(library) };
    await writeProfileArchive({ manifest, secrets: null, cookies: [], userDataDir: userData, extensions: [tree] }, backup, dest);
    expect(await entryNames(dest)).toEqual([
      "manifest.json",
      "cookies.json",
      "user-data/Local State",
      "extensions/abcdefghijklmnopabcdefghijklmnop/1.2.0/js/background.js",
      "extensions/abcdefghijklmnopabcdefghijklmnop/1.2.0/manifest.json",
      "checksums.json",
    ]);

    const extensionDir = join(tmp, "extensions-out");
    await extractProfileArchive(createReadStream(dest), () => backup, join(tmp, "staging"), { extensionDir });
    expect(await readFile(join(extensionDir, "abcdefghijklmnopabcdefghijklmnop", "1.2.0", "js", "background.js"), "utf8")).toBe("run()");
    expect(await readdir(join(tmp, "staging"))).toEqual(["Local State"]);

    const plain = join(tmp, "staging-plain");
    await extractProfileArchive(createReadStream(dest), () => backup, plain);
    expect(await readdir(plain)).toEqual(["Local State"]);
  });

  it("round-trips a passphrase archive with long, unicode and empty files", async () => {
    const userData = join(tmp, "ud");
    const longName = `Default/IndexedDB/${"x".repeat(120)}/000003.log`;
    await put(userData, longName, randomBytes(3000), 1_700_000_000_123);
    await put(userData, "Default/Bookmarks", "bookmarks ünïcode", 1_700_000_001_000);
    await put(userData, "Default/Ëxtension Data/empty", "", 1_700_000_002_500);
    await put(userData, "Default/Big", randomBytes(2_500_000), 1_700_000_003_007);
    const key: ArchiveKey = { kind: "passphrase", passphrase: "correct horse battery" };
    const dest = join(tmp, "a.adprofile");
    const progress: number[] = [];
    await writeProfileArchive(
      { manifest, secrets: { s: 1 }, cookies: [{ name: "sid", value: "v" }], userDataDir: userData },
      key,
      dest,
      { onProgress: (done, total) => progress.push(done / total) },
    );
    expect(progress.at(-1)).toBe(1);

    const staging = join(tmp, "staging");
    const result = await extractProfileArchive(createReadStream(dest), () => key, staging);
    expect(result.header.keyKind).toBe("passphrase");
    expect(result.manifest).toEqual(manifest);
    expect(result.secrets).toEqual({ s: 1 });
    expect(result.cookies).toEqual([{ name: "sid", value: "v" }]);
    expect(result.fileCount).toBe(4);
    const before = await listKeptFiles(userData);
    const after = await listKeptFiles(staging);
    expect(after.files.map((file) => file.path)).toEqual(before.files.map((file) => file.path));
    for (const file of before.files) {
      expect((await readFile(join(staging, file.path))).equals(await readFile(join(userData, file.path)))).toBe(true);
      expect(Math.round((await stat(join(staging, file.path))).mtimeMs)).toBe(Math.round(file.mtimeMs));
    }
  });

  it("refuses a passphrase shorter than the minimum and leaves no file (D3)", async () => {
    expect(MIN_PASSPHRASE_LENGTH).toBe(12);
    const userData = join(tmp, "ud");
    await mkdir(userData);
    const dest = join(tmp, "a.adprofile");
    const short: ArchiveKey = { kind: "passphrase", passphrase: "x".repeat(MIN_PASSPHRASE_LENGTH - 1) };
    await expect(
      writeProfileArchive({ manifest, secrets: null, cookies: [], userDataDir: userData }, short, dest),
    ).rejects.toThrow(/12 characters/);
    expect(await readdir(tmp)).toEqual(["ud"]);
  });

  it("refuses a manifest over 4 MiB", async () => {
    const userData = join(tmp, "ud");
    await mkdir(userData);
    const dest = join(tmp, "a.adbackup");
    const big = { pad: "x".repeat(MANIFEST_MAX_BYTES) };
    await expect(
      writeProfileArchive({ manifest: big, secrets: null, cookies: [], userDataDir: userData }, backup, dest),
    ).rejects.toThrow(/manifest/);
  });

  it("deletes the destination when a file changes during the write", async () => {
    const userData = join(tmp, "ud");
    await put(userData, "Default/History", "12345");
    const kept = await listKeptFiles(userData);
    await writeFile(join(userData, "Default/History"), "12");
    const dest = join(tmp, "a.adbackup");
    await expect(
      writeProfileArchive({ manifest, secrets: null, cookies: [], userDataDir: userData, kept }, backup, dest),
    ).rejects.toThrow(/changed size/);
    await expect(stat(dest)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps the error code of a failed write", async () => {
    const userData = join(tmp, "ud");
    await put(userData, "Default/History", "12345");
    const dest = join(tmp, "missing-folder", "a.adbackup");
    await expect(
      writeProfileArchive({ manifest, secrets: null, cookies: [], userDataDir: userData }, backup, dest),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("exports and extracts a 64 MiB profile", async () => {
    const userData = join(tmp, "ud");
    for (let index = 0; index < 16; index += 1) await put(userData, `Default/Service Worker/CacheStorage/f${index}`, randomBytes(4 * 1024 * 1024));
    const dest = join(tmp, "big.adbackup");
    const { size } = await writeProfileArchive({ manifest, secrets: null, cookies: [], userDataDir: userData }, backup, dest);
    expect(size).toBeGreaterThan(64 * 1024 * 1024);
    const result = await extractProfileArchive(createReadStream(dest), () => backup, join(tmp, "staging"));
    expect(result.fileCount).toBe(16);
    expect((await listKeptFiles(join(tmp, "staging"))).totalFileSize).toBe(64 * 1024 * 1024);
  }, 60_000);
});
