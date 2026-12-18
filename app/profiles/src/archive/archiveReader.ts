// Reads archive formats 2 and 3 (spec sections 2.2, 2.3, 2.12, 2.13, A4). The preview
// reads only the manifest and works on a slice of the file. The extract writes
// each user-data file into the staging folder, never outside it, and checks
// every checksum and size before it resolves. The caller deletes the staging
// folder on failure.

import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, utimes } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pipeline as pipelineWithCallback } from "node:stream";
import { createGunzip } from "node:zlib";
import { unlockArchiveKey } from "../crypto.ts";
import { asArchiveError, damaged } from "./archiveErrors.ts";
import { checksumOf, EXTENSIONS_PREFIX, MANIFEST_MAX_BYTES, type EntryChecksum } from "./archiveWriter.ts";
import { ChunkDecryptor } from "./chunkCipher.ts";
import { HEADER_PREFIX_LENGTH, headerLength, parseHeader, publicHeader, type ArchiveHeader, type ArchiveKey, type HeaderFields } from "./header.ts";
import { ByteReader, padTo, readBody, readTarEntries, type TarEntry } from "./tarReader.ts";

export const PREVIEW_SLICE_BYTES = 8 * 1024 * 1024;
const JSON_ENTRY_MAX_BYTES = 64 * 1024 * 1024;
const USER_DATA = "user-data/";

export type KeyResolver = (header: ArchiveHeader) => ArchiveKey | Promise<ArchiveKey>;

export interface ExtractedArchive {
  header: ArchiveHeader;
  manifest: unknown;
  secrets: unknown | null;
  cookies: unknown[];
  fileCount: number;
}

export interface ExtractOptions {
  onProgress?(bytesDone: number): void;
  // The folder that takes the extensions/<id>/<version>/ entries. Absent, the
  // extract checks those entries against checksums.json and writes them nowhere.
  extensionDir?: string;
}

interface OpenedArchive {
  header: HeaderFields;
  tar: ByteReader;
  close(): void;
}

async function readUpTo(raw: ByteReader, count: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const piece of raw.pieces(count)) parts.push(piece);
  return Buffer.concat(parts);
}

// The format version names the header length, so a format 2 header is not over-read.
async function readHeaderFields(raw: ByteReader): Promise<HeaderFields> {
  const prefix = await readUpTo(raw, HEADER_PREFIX_LENGTH);
  const rest = await readUpTo(raw, headerLength(prefix) - prefix.length);
  return parseHeader(Buffer.concat([prefix, rest]));
}

export async function readArchiveHeader(source: Readable): Promise<ArchiveHeader> {
  try {
    return publicHeader(await readHeaderFields(new ByteReader(source[Symbol.asyncIterator]())));
  } finally {
    source.destroy();
  }
}

async function openArchive(source: Readable, resolveKey: KeyResolver, allowTruncated: boolean): Promise<OpenedArchive> {
  try {
    const raw = new ByteReader(source[Symbol.asyncIterator]());
    const header = await readHeaderFields(raw);
    const cipherKey = await unlockArchiveKey(header, await resolveKey(publicHeader(header)));
    const plain = pipelineWithCallback(
      Readable.from(raw.rest(), { objectMode: false }),
      new ChunkDecryptor(header, cipherKey, { allowTruncated }),
      createGunzip(),
      // Each stream also rejects its reader with the error, which the caller sees.
      (error) => void error,
    );
    const close = (): void => {
      plain.destroy();
      source.destroy();
    };
    return { header, tar: new ByteReader(plain[Symbol.asyncIterator]()), close };
  } catch (error) {
    source.destroy();
    throw error;
  }
}

async function readWhole(tar: ByteReader, entry: TarEntry, cap: number): Promise<Buffer> {
  if (entry.type !== "file" || entry.size > cap) {
    throw damaged(`the archive entry ${entry.path} has ${entry.size} bytes; the limit is ${cap}`);
  }
  return (await tar.exactly(entry.size)) ?? Buffer.alloc(0);
}

function parseJson(bytes: Buffer, what: string): unknown {
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    throw damaged(`${what} is not valid JSON: ${(error as Error).message}`);
  }
}

async function firstManifest(entries: AsyncGenerator<TarEntry>, tar: ByteReader): Promise<{ manifest: unknown; size: number }> {
  const first = await entries.next();
  if (first.done || first.value.path !== "manifest.json") throw damaged("the archive does not start with manifest.json");
  const bytes = await readWhole(tar, first.value, MANIFEST_MAX_BYTES);
  return { manifest: parseJson(bytes, "manifest.json"), size: first.value.size };
}

export async function readArchiveManifest(
  source: Readable,
  key: KeyResolver,
): Promise<{ header: ArchiveHeader; manifest: unknown }> {
  const opened = await openArchive(source, key, true);
  try {
    const { manifest } = await firstManifest(readTarEntries(opened.tar), opened.tar);
    return { header: publicHeader(opened.header), manifest };
  } catch (error) {
    throw asArchiveError(error);
  } finally {
    opened.close();
  }
}

export async function extractProfileArchive(
  source: Readable,
  key: KeyResolver,
  stagingDir: string,
  options: ExtractOptions = {},
): Promise<ExtractedArchive> {
  const opened = await openArchive(source, key, false);
  try {
    const result = await extractEntries(opened.tar, resolve(stagingDir), options);
    await drain(opened.tar);
    return { header: publicHeader(opened.header), ...result };
  } catch (error) {
    throw asArchiveError(error);
  } finally {
    opened.close();
  }
}

type Extracted = Omit<ExtractedArchive, "header">;

async function extractEntries(tar: ByteReader, stagingRoot: string, options: ExtractOptions): Promise<Extracted> {
  const extensionRoot = options.extensionDir === undefined ? null : resolve(options.extensionDir);
  const entries = readTarEntries(tar);
  const { manifest, size } = await firstManifest(entries, tar);
  await skipPadding(tar, size);
  const seen = new Map<string, EntryChecksum>();
  const progress = { done: 0 };
  let secrets: unknown | null = null;
  let cookies: unknown[] | null = null;
  let checksums: unknown = null;
  let fileCount = 0;
  for await (const entry of entries) {
    refuseUnsafePath(entry.path);
    if (checksums !== null) throw damaged(`the entry ${entry.path} follows checksums.json`);
    if (seen.has(entry.path)) throw damaged(`the archive holds ${entry.path} twice`);
    if (entry.path === "secrets.json" && cookies === null) {
      secrets = await jsonEntry(tar, entry, seen);
    } else if (entry.path === "cookies.json" && cookies === null) {
      const parsed = await jsonEntry(tar, entry, seen);
      if (!Array.isArray(parsed)) throw damaged("cookies.json is not a list");
      cookies = parsed;
    } else if (entry.path === "checksums.json" && cookies !== null) {
      checksums = parseJson(await readWhole(tar, entry, JSON_ENTRY_MAX_BYTES), "checksums.json");
      await skipPadding(tar, entry.size);
    } else if (entry.path.startsWith(USER_DATA) && cookies !== null) {
      const target = stagedPath(stagingRoot, entry.path);
      if (entry.type === "directory") await mkdir(target, { recursive: true });
      else {
        seen.set(entry.path, await writeFileEntry(tar, entry, target, progress, options));
        fileCount += 1;
      }
    } else if (entry.path.startsWith(EXTENSIONS_PREFIX) && cookies !== null && entry.type === "file") {
      seen.set(entry.path, await extensionEntry(tar, entry, extensionRoot, progress, options));
    } else {
      throw damaged(`the archive holds an unexpected entry ${JSON.stringify(entry.path)}`);
    }
  }
  if (cookies === null || checksums === null) throw damaged("the archive has no cookies.json or no checksums.json");
  verifyChecksums(seen, checksums);
  return { manifest, secrets, cookies, fileCount };
}

// An entry of an extension version folder: <id>/<version>/<path> under the root.
async function extensionEntry(
  tar: ByteReader,
  entry: TarEntry,
  root: string | null,
  progress: { done: number },
  options: ExtractOptions,
): Promise<EntryChecksum> {
  const rel = entry.path.slice(EXTENSIONS_PREFIX.length);
  if (rel.split("/").length < 3) throw damaged(`the archive entry ${JSON.stringify(entry.path)} names no extension version folder`);
  if (root !== null) return writeFileEntry(tar, entry, contained(root, rel, entry.path), progress, options);
  const hash = createHash("sha256");
  let size = 0;
  for await (const piece of readBody(tar, entry)) {
    hash.update(piece);
    size += piece.length;
  }
  return { sha256: hash.digest("hex"), size };
}

async function jsonEntry(tar: ByteReader, entry: TarEntry, seen: Map<string, EntryChecksum>): Promise<unknown> {
  const bytes = await readWhole(tar, entry, JSON_ENTRY_MAX_BYTES);
  await skipPadding(tar, entry.size);
  seen.set(entry.path, checksumOf(bytes));
  return parseJson(bytes, entry.path);
}

async function skipPadding(tar: ByteReader, size: number): Promise<void> {
  const pad = padTo(size);
  if (pad > 0 && (await tar.exactly(pad)) === null) throw damaged("the tar ends inside an entry");
}

// The plaintext must run to its end, so the cipher sees the chunk with the last flag.
async function drain(tar: ByteReader): Promise<void> {
  const rest = tar.rest();
  while (!(await rest.next()).done);
}

function refuseUnsafePath(path: string): void {
  const segments = path.replace(/\/$/, "").split("/");
  const unsafe =
    path.startsWith("/") ||
    path.includes("\\") ||
    path.includes("\0") ||
    /^[A-Za-z]:/.test(path) ||
    segments.some((segment) => segment === "" || segment === "." || segment === "..");
  if (unsafe) throw damaged(`the archive holds an unsafe path ${JSON.stringify(path)}`);
}

function stagedPath(stagingRoot: string, path: string): string {
  return contained(stagingRoot, path.slice(USER_DATA.length).replace(/\/$/, ""), path);
}

function contained(root: string, rel: string, path: string): string {
  const target = resolve(root, ...rel.split("/"));
  if (rel === "" || !target.startsWith(root + sep)) {
    throw damaged(`the archive path ${JSON.stringify(path)} points outside its folder`);
  }
  return target;
}

async function writeFileEntry(
  tar: ByteReader,
  entry: TarEntry,
  target: string,
  progress: { done: number },
  options: ExtractOptions,
): Promise<EntryChecksum> {
  await mkdir(resolve(target, ".."), { recursive: true });
  const hash = createHash("sha256");
  let size = 0;
  await pipeline(
    readBody(tar, entry),
    async function* (pieces: AsyncIterable<Buffer>) {
      for await (const piece of pieces) {
        hash.update(piece);
        size += piece.length;
        progress.done += piece.length;
        options.onProgress?.(progress.done);
        yield piece;
      }
    },
    createWriteStream(target, { flags: "wx" }),
  );
  const mtime = new Date(entry.mtimeMs);
  await utimes(target, mtime, mtime);
  return { sha256: hash.digest("hex"), size };
}

function verifyChecksums(seen: Map<string, EntryChecksum>, checksums: unknown): void {
  const listed = (checksums as { entries?: unknown } | null)?.entries;
  if (typeof listed !== "object" || listed === null) throw damaged("checksums.json has no entries");
  const table = listed as Record<string, Partial<EntryChecksum> | undefined>;
  for (const [path, actual] of seen) {
    const expected = table[path];
    if (expected?.sha256 !== actual.sha256 || expected.size !== actual.size) {
      throw damaged(`${path} does not match its checksum`);
    }
  }
  const missing = Object.keys(table).filter((path) => !seen.has(path));
  if (missing.length > 0) throw damaged(`the archive lacks ${missing.length} entries that checksums.json lists`);
}
