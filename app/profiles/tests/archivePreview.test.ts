import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import {
  ArchiveError,
  PREVIEW_SLICE_BYTES,
  readArchiveManifest,
  writeProfileArchive,
  type ArchiveHeader,
  type ArchiveKey,
} from "../src/index.ts";
import { HEADER_LENGTH } from "../src/archive/header.ts";

const backupKey = randomBytes(32);
const backup: ArchiveKey = { kind: "backup", key: backupKey };
// About 1.5 MiB of JSON that gzip cannot shrink, so the manifest spans chunks.
const manifest = { name: "Big profile", pad: randomBytes(1_150_000).toString("base64") };
let tmp: string;
let archive: Buffer;

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "profiles-preview-"));
  const userData = join(tmp, "ud");
  await mkdir(join(userData, "Default"), { recursive: true });
  await writeFile(join(userData, "Default", "IndexedDB.bin"), randomBytes(20 * 1024 * 1024));
  const dest = join(tmp, "big.adbackup");
  await writeProfileArchive({ manifest, secrets: null, cookies: [], userDataDir: userData }, backup, dest);
  archive = await readFile(dest);
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("preview from the head of the file (D12)", () => {
  it("reads the manifest from the first 8 MiB of a 20 MiB archive", async () => {
    expect(archive.length).toBeGreaterThan(20 * 1024 * 1024);
    const seen: ArchiveHeader[] = [];
    const result = await readArchiveManifest(Readable.from([archive.subarray(0, PREVIEW_SLICE_BYTES)]), (header) => {
      seen.push(header);
      return backup;
    });
    expect(result.manifest).toEqual(manifest);
    expect(result.header.keyKind).toBe("backup");
    expect(seen).toHaveLength(1);
  });

  it("resolves without waiting for the end of the stream", async () => {
    const source = new PassThrough();
    source.write(archive.subarray(0, PREVIEW_SLICE_BYTES));
    const result = await readArchiveManifest(source, () => backup);
    expect(result.manifest).toEqual(manifest);
    expect(source.destroyed).toBe(true);
  });

  it("reads the manifest of a whole small archive", async () => {
    const userData = join(tmp, "small");
    await mkdir(userData);
    const dest = join(tmp, "small.adbackup");
    await writeProfileArchive({ manifest: { name: "small" }, secrets: null, cookies: [], userDataDir: userData }, backup, dest);
    const result = await readArchiveManifest(Readable.from([await readFile(dest)]), () => backup);
    expect(result.manifest).toEqual({ name: "small" });
  });

  it("refuses a slice whose manifest chunk is changed", async () => {
    const slice = Buffer.from(archive.subarray(0, PREVIEW_SLICE_BYTES));
    const inSecondChunk = HEADER_LENGTH + 1024 * 1024 + 16 + 500;
    slice[inSecondChunk] = slice[inSecondChunk]! ^ 0x80;
    await expect(readArchiveManifest(Readable.from([slice]), () => backup)).rejects.toMatchObject({
      code: "archive_damaged",
    });
  });

  it("refuses a slice that ends inside the manifest", async () => {
    const error = await readArchiveManifest(Readable.from([archive.subarray(0, 600_000)]), () => backup).catch(
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(ArchiveError);
  });
});
