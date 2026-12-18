import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { gzipSync } from "node:zlib";
import {
  ArchiveError,
  backupKeyId,
  extractProfileArchive,
  readArchiveManifest,
  writeProfileArchive,
  type ArchiveErrorCode,
  type ArchiveKey,
} from "../src/index.ts";
import { checksumOf } from "../src/archive/archiveWriter.ts";
import { CHUNK_PLAIN_BYTES, ChunkEncryptor, TAG_LENGTH } from "../src/archive/chunkCipher.ts";
import { HEADER_LENGTH, newHeader, newHeaderParams } from "../src/archive/header.ts";
import { keyCheckOf } from "../src/crypto.ts";
import { TAR_END, tarPadding, ustarBlock, type TarTypeflag } from "../src/archive/tarWriter.ts";

const SEALED = CHUNK_PLAIN_BYTES + TAG_LENGTH;
const backupKey = randomBytes(32);
const backup: ArchiveKey = { kind: "backup", key: backupKey };
const passphrase: ArchiveKey = { kind: "passphrase", passphrase: "a passphrase of length" };
let fixtures: string;
let archive: Buffer;
let sibling: Buffer;
// One chunk under a passphrase, like a small export.
let small: Buffer;
let tmp: string;

async function writeArchive(dir: string, key: ArchiveKey, name: string): Promise<Buffer> {
  const userData = join(dir, `${name}-ud`);
  await mkdir(join(userData, "Default"), { recursive: true });
  // Random bytes do not compress, so the archive spans several 1 MiB chunks.
  await writeFile(join(userData, "Default", "History"), randomBytes(4 * CHUNK_PLAIN_BYTES));
  const dest = join(dir, `${name}.adbackup`);
  await writeProfileArchive({ manifest: { name }, secrets: null, cookies: [], userDataDir: userData }, key, dest);
  return readFile(dest);
}

beforeAll(async () => {
  fixtures = await mkdtemp(join(tmpdir(), "profiles-tamper-fixtures-"));
  archive = await writeArchive(fixtures, backup, "main");
  sibling = await writeArchive(fixtures, backup, "sibling");
  const smallUserData = join(fixtures, "small-ud");
  await mkdir(smallUserData);
  await writeFile(join(smallUserData, "Preferences"), "{}");
  const smallDest = join(fixtures, "small.adprofile");
  await writeProfileArchive({ manifest: {}, secrets: null, cookies: [], userDataDir: smallUserData }, passphrase, smallDest);
  small = await readFile(smallDest);
  return () => rm(fixtures, { recursive: true, force: true });
});

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "profiles-tamper-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function chunkAt(bytes: Buffer, index: number): Buffer {
  return bytes.subarray(HEADER_LENGTH + index * SEALED, HEADER_LENGTH + (index + 1) * SEALED);
}

async function previewCode(bytes: Buffer, key: ArchiveKey): Promise<ArchiveErrorCode> {
  const error = await readArchiveManifest(Readable.from([bytes]), () => key).then(
    () => null,
    (failure: unknown) => failure,
  );
  expect(error).toBeInstanceOf(ArchiveError);
  return (error as ArchiveError).code;
}

async function extractCode(bytes: Buffer, key: ArchiveKey = backup): Promise<ArchiveErrorCode> {
  const staging = join(tmp, "stage", "inner");
  const error = await extractProfileArchive(Readable.from([bytes]), () => key, staging).then(
    () => null,
    (failure: unknown) => failure,
  );
  // The caller deletes the staging folder on failure.
  await rm(staging, { recursive: true, force: true });
  expect(error).toBeInstanceOf(ArchiveError);
  return (error as ArchiveError).code;
}

// A case runs up to six scrypt derivations, which take seconds on a slow CPU.
describe("tampering (D2)", { timeout: 20_000 }, () => {
  it("opens the untouched archive", async () => {
    const result = await extractProfileArchive(Readable.from([archive]), () => backup, join(tmp, "ok"));
    expect(result.fileCount).toBe(1);
  });

  it("fails one changed byte in the middle with archive_damaged", async () => {
    const changed = Buffer.from(archive);
    const middle = HEADER_LENGTH + 2 * SEALED + 1000;
    changed[middle] = changed[middle]! ^ 0x01;
    expect(await extractCode(changed)).toBe("archive_damaged");
  });

  it("fails a file cut at a chunk boundary or inside a chunk with archive_damaged", async () => {
    expect(await extractCode(archive.subarray(0, HEADER_LENGTH + 2 * SEALED))).toBe("archive_damaged");
    expect(await extractCode(archive.subarray(0, HEADER_LENGTH + 2 * SEALED + 777))).toBe("archive_damaged");
    expect(await extractCode(archive.subarray(0, archive.length - 1))).toBe("archive_damaged");
  });

  it("fails bytes appended after the last chunk with archive_damaged", async () => {
    expect(await extractCode(Buffer.concat([archive, randomBytes(64)]))).toBe("archive_damaged");
  });

  it("fails two swapped chunks with archive_damaged", async () => {
    const swapped = Buffer.concat([
      archive.subarray(0, HEADER_LENGTH + SEALED),
      chunkAt(archive, 2),
      chunkAt(archive, 1),
      archive.subarray(HEADER_LENGTH + 3 * SEALED),
    ]);
    expect(await extractCode(swapped)).toBe("archive_damaged");
  });

  it("fails a chunk spliced from another archive with the same key with archive_damaged", async () => {
    const spliced = Buffer.concat([
      archive.subarray(0, HEADER_LENGTH + 2 * SEALED),
      chunkAt(sibling, 2),
      archive.subarray(HEADER_LENGTH + 3 * SEALED),
    ]);
    expect(await extractCode(spliced)).toBe("archive_damaged");
  });

  it("fails a wrong backup key and a wrong key kind with wrong_passphrase", async () => {
    expect(await extractCode(archive, { kind: "backup", key: randomBytes(32) })).toBe("wrong_passphrase");
    expect(await extractCode(archive, passphrase)).toBe("wrong_passphrase");
  });

  it("fails a wrong passphrase with wrong_passphrase on extract and on preview", async () => {
    const userData = join(tmp, "ud");
    await mkdir(userData);
    const dest = join(tmp, "p.adprofile");
    await writeProfileArchive({ manifest: {}, secrets: null, cookies: [], userDataDir: userData }, passphrase, dest);
    const wrong: ArchiveKey = { kind: "passphrase", passphrase: "not the passphrase" };
    expect(await extractCode(await readFile(dest), wrong)).toBe("wrong_passphrase");
    await expect(readArchiveManifest(createReadStream(dest), () => wrong)).rejects.toMatchObject({
      code: "wrong_passphrase",
    });
  });

  it("fails a changed byte in chunk 0 with archive_damaged on extract and on preview", async () => {
    for (const [bytes, key] of [[archive, backup], [small, passphrase]] as const) {
      const changed = Buffer.from(bytes);
      changed[HEADER_LENGTH + 100] = changed[HEADER_LENGTH + 100]! ^ 0x01;
      expect(await extractCode(changed, key)).toBe("archive_damaged");
      expect(await previewCode(changed, key)).toBe("archive_damaged");
    }
  });

  it("fails a file cut inside chunk 0 with archive_damaged on extract and on preview", async () => {
    for (const [bytes, key] of [[archive, backup], [small, passphrase]] as const) {
      const cut = bytes.subarray(0, Math.min(bytes.length, HEADER_LENGTH + SEALED) - 300);
      expect(await extractCode(cut, key)).toBe("archive_damaged");
      expect(await previewCode(cut, key)).toBe("archive_damaged");
    }
  });

  it("fails a wrong passphrase with wrong_passphrase before it reads chunk 0", async () => {
    const wrong: ArchiveKey = { kind: "passphrase", passphrase: "not the passphrase" };
    expect(await extractCode(small.subarray(0, HEADER_LENGTH), wrong)).toBe("wrong_passphrase");
  });

  it("fails a wrong magic, an old version and a short file with not_a_profile_file", async () => {
    const magic = Buffer.from(archive);
    magic.write("NOTAPROF", 0, "ascii");
    expect(await extractCode(magic)).toBe("not_a_profile_file");
    const version = Buffer.from(archive);
    version.writeUInt16BE(1, 8);
    expect(await extractCode(version)).toBe("not_a_profile_file");
    expect(await extractCode(Buffer.from("ADVP"))).toBe("not_a_profile_file");
  });
});

// A format 2 archive, written before the header got its key check.
describe("format 2 archive", () => {
  const fixture = join(import.meta.dirname, "fixtures", "format2-passphrase.adprofile");
  const key: ArchiveKey = { kind: "passphrase", passphrase: "format two fixture passphrase" };
  const FORMAT_2_HEADER_LENGTH = 45;

  it("opens with its passphrase on extract and on preview", async () => {
    const result = await extractProfileArchive(createReadStream(fixture), () => key, join(tmp, "v2"));
    expect(result.header.formatVersion).toBe(2);
    expect(result.fileCount).toBe(1);
    expect(await readFile(join(tmp, "v2", "Default", "Preferences"), "utf8")).toBe('{"fixture":"format 2"}');
    const preview = await readArchiveManifest(createReadStream(fixture), () => key);
    expect(preview.manifest).toEqual({ name: "format 2 fixture" });
  });

  it("answers wrong_passphrase for a wrong passphrase and for a changed byte in chunk 0", async () => {
    const bytes = await readFile(fixture);
    expect(await extractCode(bytes, { kind: "passphrase", passphrase: "not the passphrase" })).toBe("wrong_passphrase");
    const changed = Buffer.from(bytes);
    changed[FORMAT_2_HEADER_LENGTH + 10] = changed[FORMAT_2_HEADER_LENGTH + 10]! ^ 0x01;
    expect(await extractCode(changed, key)).toBe("wrong_passphrase");
  });
});

function entry(path: string, body: Buffer | string, typeflag: TarTypeflag = "0", linkname?: string): Buffer {
  const bytes = Buffer.from(body);
  const head = ustarBlock({ name: path, size: bytes.length, mtimeSeconds: 1_700_000_000, typeflag, linkname });
  return Buffer.concat([head, bytes, tarPadding(bytes.length)]);
}

async function craft(entries: Buffer[]): Promise<Buffer> {
  const params = newHeaderParams("backup", backupKeyId(backupKey));
  const header = newHeader(params, keyCheckOf(backupKey, params.salt));
  const dest = join(tmp, "crafted.adbackup");
  const plain = gzipSync(Buffer.concat([...entries, TAR_END]));
  await pipeline(Readable.from([plain]), new ChunkEncryptor(header, backupKey), createWriteStream(dest));
  return readFile(dest);
}

const head = [entry("manifest.json", "{}"), entry("cookies.json", "[]")];

function checksums(files: Record<string, Buffer | string>): Buffer {
  const entries = Object.fromEntries(Object.entries(files).map(([path, body]) => [path, checksumOf(Buffer.from(body))]));
  return entry("checksums.json", JSON.stringify({ entries }));
}

describe("crafted archives", () => {
  it("restores a well-formed crafted archive", async () => {
    const bytes = await craft([...head, entry("user-data/Default/Prefs", "x"), checksums({ "cookies.json": "[]", "user-data/Default/Prefs": "x" })]);
    const staging = join(tmp, "stage", "inner");
    await extractProfileArchive(Readable.from([bytes]), () => backup, staging);
    expect(await readFile(join(staging, "Default", "Prefs"), "utf8")).toBe("x");
  });

  it.each([
    ["a parent path", "user-data/../x"],
    ["a deep parent path", "user-data/../../x"],
    ["a bare parent path", "../x"],
    ["an absolute path", "/tmp/x"],
    ["a dot segment", "user-data/./x"],
  ])("refuses %s and writes nothing outside staging", async (_label, path) => {
    const bytes = await craft([...head, entry(path, "evil"), checksums({ "cookies.json": "[]", [path]: "evil" })]);
    expect(await extractCode(bytes)).toBe("archive_damaged");
    expect(await readdir(tmp)).toEqual(expect.not.arrayContaining(["x"]));
    await expect(stat(join(tmp, "stage", "x"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses a symbolic link and a hard link entry", async () => {
    for (const typeflag of ["2", "1"] as const) {
      const bytes = await craft([...head, entry("user-data/Default/link", "", typeflag, "/etc/passwd")]);
      expect(await extractCode(bytes)).toBe("archive_damaged");
    }
  });

  it("refuses a checksum mismatch, a size mismatch and a missing checksums.json", async () => {
    const body = entry("user-data/Default/Prefs", "x");
    const wrongSum = await craft([...head, body, checksums({ "cookies.json": "[]", "user-data/Default/Prefs": "y" })]);
    expect(await extractCode(wrongSum)).toBe("archive_damaged");
    const sizes = {
      entries: { "cookies.json": checksumOf(Buffer.from("[]")), "user-data/Default/Prefs": { ...checksumOf(Buffer.from("x")), size: 2 } },
    };
    const wrongSize = await craft([...head, body, entry("checksums.json", JSON.stringify(sizes))]);
    expect(await extractCode(wrongSize)).toBe("archive_damaged");
    const noSums = await craft([...head, body]);
    expect(await extractCode(noSums)).toBe("archive_damaged");
    const extraListed = await craft([...head, body, checksums({ "cookies.json": "[]", "user-data/Default/Prefs": "x", "user-data/gone": "z" })]);
    expect(await extractCode(extraListed)).toBe("archive_damaged");
  });

  it("refuses an archive that does not start with manifest.json", async () => {
    const bytes = await craft([entry("cookies.json", "[]"), entry("manifest.json", "{}"), checksums({ "cookies.json": "[]" })]);
    expect(await extractCode(bytes)).toBe("archive_damaged");
  });
});
