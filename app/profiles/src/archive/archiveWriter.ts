// Writes archive format 3 (spec sections 2.2, 2.3, A4) as one stream: tar
// blocks, then gzip level 1, then the chunk cipher, then the file. Each file
// streams through with backpressure, so memory stays flat for any profile size.
// On any failure the partial file is deleted and the error goes up unchanged.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { backupKeyId, deriveArchiveKey, keyCheckOf, MIN_PASSPHRASE_LENGTH } from "../crypto.ts";
import { ChunkEncryptor } from "./chunkCipher.ts";
import { listKeptFiles, type KeptFile, type KeptFiles } from "./exclusions.ts";
import { newHeader, newHeaderParams, type ArchiveKey } from "./header.ts";
import { fileHeader, TAR_END, tarPadding } from "./tarWriter.ts";

export const MANIFEST_MAX_BYTES = 4 * 1024 * 1024;
const GZIP_LEVEL = 1;
const READ_CHUNK_BYTES = 256 * 1024;

export interface WriteArchiveInput {
  manifest: object;
  secrets: object | null;
  cookies: unknown[];
  userDataDir: string;
  kept?: KeptFiles;
  // Folders outside the user-data-dir, written as extensions/<prefix>/<path>.
  extensions?: ArchiveTree[];
}

// prefix is <extension id>/<version> (profile-extensions spec 2.4, 2.11).
export interface ArchiveTree {
  prefix: string;
  dir: string;
  files: KeptFile[];
}

export const EXTENSIONS_PREFIX = "extensions/";

export interface WriteArchiveOptions {
  onProgress?(bytesDone: number, bytesTotal: number): void;
}

export interface EntryChecksum {
  sha256: string;
  size: number;
}

export async function writeProfileArchive(
  input: WriteArchiveInput,
  key: ArchiveKey,
  destPath: string,
  options: WriteArchiveOptions = {},
): Promise<{ size: number }> {
  try {
    if (key.kind === "passphrase" && [...key.passphrase].length < MIN_PASSPHRASE_LENGTH) {
      throw new Error(`an export passphrase needs ${MIN_PASSPHRASE_LENGTH} characters or more`);
    }
    const manifest = jsonBytes(input.manifest);
    if (manifest.length > MANIFEST_MAX_BYTES) {
      throw new Error(`the manifest has ${manifest.length} bytes; the limit is ${MANIFEST_MAX_BYTES}`);
    }
    const kept = input.kept ?? (await listKeptFiles(input.userDataDir));
    const params = newHeaderParams(key.kind, key.kind === "backup" ? backupKeyId(key.key) : null);
    const cipherKey = await deriveArchiveKey(params, key);
    const header = newHeader(params, keyCheckOf(cipherKey, params.salt));
    await pipeline(
      Readable.from(tarStream(input, kept, manifest, options), { objectMode: false }),
      createGzip({ level: GZIP_LEVEL }),
      new ChunkEncryptor(header, cipherKey),
      createWriteStream(destPath),
    );
    return { size: (await stat(destPath)).size };
  } catch (error) {
    await rm(destPath, { force: true });
    throw error;
  }
}

function jsonBytes(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value), "utf8");
}

export function checksumOf(bytes: Buffer): EntryChecksum {
  return { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
}

function* memoryEntry(path: string, body: Buffer, mtimeMs: number): Generator<Buffer> {
  yield fileHeader(path, body.length, mtimeMs);
  yield body;
  yield tarPadding(body.length);
}

async function* tarStream(
  input: WriteArchiveInput,
  kept: KeptFiles,
  manifest: Buffer,
  options: WriteArchiveOptions,
): AsyncGenerator<Buffer> {
  const now = Date.now();
  const sums: Record<string, EntryChecksum> = {};
  yield* memoryEntry("manifest.json", manifest, now);
  if (input.secrets !== null) {
    const secrets = jsonBytes(input.secrets);
    sums["secrets.json"] = checksumOf(secrets);
    yield* memoryEntry("secrets.json", secrets, now);
  }
  const cookies = jsonBytes(input.cookies);
  sums["cookies.json"] = checksumOf(cookies);
  yield* memoryEntry("cookies.json", cookies, now);
  const trees = input.extensions ?? [];
  const treeBytes = trees.reduce((sum, tree) => sum + tree.files.reduce((size, file) => size + file.size, 0), 0);
  const progress = { done: 0, total: kept.totalFileSize + treeBytes };
  for (const file of kept.files) {
    sums[`user-data/${file.path}`] = yield* fileEntry(input.userDataDir, "user-data/", file, progress, options);
  }
  for (const tree of trees) {
    const prefix = `${EXTENSIONS_PREFIX}${tree.prefix}/`;
    for (const file of tree.files) sums[`${prefix}${file.path}`] = yield* fileEntry(tree.dir, prefix, file, progress, options);
  }
  yield* memoryEntry("checksums.json", jsonBytes({ entries: sums }), now);
  yield TAR_END;
}

async function* fileEntry(
  dir: string,
  prefix: string,
  file: KeptFile,
  progress: { done: number; total: number },
  options: WriteArchiveOptions,
): AsyncGenerator<Buffer, EntryChecksum> {
  const hash = createHash("sha256");
  let size = 0;
  yield fileHeader(`${prefix}${file.path}`, file.size, file.mtimeMs);
  for await (const piece of createReadStream(join(dir, file.path), { highWaterMark: READ_CHUNK_BYTES })) {
    const bytes = piece as Buffer;
    size += bytes.length;
    if (size > file.size) break;
    hash.update(bytes);
    yield bytes;
    progress.done += bytes.length;
    options.onProgress?.(progress.done, progress.total);
  }
  if (size !== file.size) {
    throw new Error(`${file.path} changed size during the export (${file.size} bytes listed, ${size} read)`);
  }
  yield tarPadding(file.size);
  return { sha256: hash.digest("hex"), size };
}
