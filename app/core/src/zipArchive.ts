// A small zip reader for extension archives (profile-extensions spec 2.6, R5), on node:zlib with
// the stored and deflate methods only. It checks every central directory entry (path, type,
// size) before it writes one file, so a refused archive writes nothing.

import { crc32, inflateRawSync } from "node:zlib";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { ExtensionRefusalError, refusals } from "./extensionRefusal.ts";

export interface ArchiveLimits {
  maxPackageBytes: number;
  maxUnpackedBytes: number;
}

export const ARCHIVE_LIMITS: ArchiveLimits = {
  maxPackageBytes: 256 * 1024 * 1024,
  maxUnpackedBytes: 512 * 1024 * 1024,
};

interface ZipEntry {
  path: string;
  directory: boolean;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const UNIX_HOST = 3;
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

function unsafe(detail: string): ExtensionRefusalError {
  return new ExtensionRefusalError(refusals.unsafeArchive(detail));
}

function findEndOfCentralDirectory(archive: Buffer): number {
  const lowest = Math.max(0, archive.length - 22 - 0xffff);
  for (let offset = archive.length - 22; offset >= lowest; offset -= 1) {
    if (archive.readUInt32LE(offset) === EOCD_SIGNATURE) return offset;
  }
  throw unsafe("no zip end-of-archive record");
}

// Returns the relative path of an entry, or refuses `..`, an absolute path and a drive letter.
function safeEntryPath(rawName: string): string {
  const name = rawName.replaceAll("\\", "/");
  if (name.includes("\0")) throw unsafe(`a name with a NUL byte`);
  if (name.startsWith("/") || /^[A-Za-z]:/.test(name)) throw unsafe(`absolute path ${rawName}`);
  const parts = name.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.includes("..")) throw unsafe(`parent path ${rawName}`);
  if (parts.length === 0) throw unsafe(`empty path ${JSON.stringify(rawName)}`);
  return parts.join("/");
}

function readCentralDirectory(archive: Buffer): ZipEntry[] {
  const eocd = findEndOfCentralDirectory(archive);
  const count = archive.readUInt16LE(eocd + 10);
  let offset = archive.readUInt32LE(eocd + 16);
  const entries: ZipEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > archive.length || archive.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
      throw unsafe("a broken central directory");
    }
    const madeBy = archive.readUInt16LE(offset + 4);
    const flags = archive.readUInt16LE(offset + 8);
    const nameLength = archive.readUInt16LE(offset + 28);
    const extraLength = archive.readUInt16LE(offset + 30);
    const commentLength = archive.readUInt16LE(offset + 32);
    const rawName = archive.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    const mode = archive.readUInt32LE(offset + 38) >>> 16;
    const entry: ZipEntry = {
      path: safeEntryPath(rawName),
      directory: rawName.endsWith("/") || rawName.endsWith("\\"),
      method: archive.readUInt16LE(offset + 10),
      crc: archive.readUInt32LE(offset + 16),
      compressedSize: archive.readUInt32LE(offset + 20),
      size: archive.readUInt32LE(offset + 24),
      localHeaderOffset: archive.readUInt32LE(offset + 42),
    };
    if (madeBy >> 8 === UNIX_HOST && (mode & S_IFMT) === S_IFLNK) throw unsafe(`symlink ${rawName}`);
    if ((flags & 0x1) !== 0) throw unsafe(`encrypted entry ${rawName}`);
    if (entry.method !== 0 && entry.method !== 8) throw unsafe(`compression method ${entry.method} in ${rawName}`);
    if (entry.size === 0xffffffff || entry.compressedSize === 0xffffffff) throw unsafe(`zip64 entry ${rawName}`);
    entries.push(entry);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function entryData(archive: Buffer, entry: ZipEntry): Buffer {
  const local = entry.localHeaderOffset;
  if (local + 30 > archive.length || archive.readUInt32LE(local) !== LOCAL_SIGNATURE) {
    throw unsafe(`a broken local header for ${entry.path}`);
  }
  const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
  if (start + entry.compressedSize > archive.length) throw unsafe(`truncated data for ${entry.path}`);
  const raw = archive.subarray(start, start + entry.compressedSize);
  let data: Buffer;
  if (entry.method === 0) data = raw;
  else {
    try {
      data = inflateRawSync(raw, { maxOutputLength: Math.max(1, entry.size) });
    } catch (error) {
      throw unsafe(`bad deflate data in ${entry.path} (${(error as Error).message})`);
    }
  }
  if (data.length !== entry.size || crc32(data) !== entry.crc) throw unsafe(`a size or CRC mismatch in ${entry.path}`);
  return data;
}

export async function unpackZip(
  archive: Buffer,
  destDir: string,
  limits: ArchiveLimits = ARCHIVE_LIMITS,
): Promise<{ bytes: number }> {
  if (archive.length > limits.maxPackageBytes) {
    throw new ExtensionRefusalError(refusals.tooLarge("package", limits.maxPackageBytes));
  }
  const entries = readCentralDirectory(archive);
  const bytes = entries.reduce((sum, entry) => sum + (entry.directory ? 0 : entry.size), 0);
  if (bytes > limits.maxUnpackedBytes) {
    throw new ExtensionRefusalError(refusals.tooLarge("unpacked", limits.maxUnpackedBytes));
  }
  const root = resolve(destDir);
  const files = new Set<string>();
  for (const entry of entries) {
    const target = resolve(root, entry.path);
    if (!target.startsWith(root + sep)) throw unsafe(`path ${entry.path} leaves the folder`);
    if (!entry.directory && files.has(entry.path)) throw unsafe(`duplicate entry ${entry.path}`);
    files.add(entry.path);
  }
  await mkdir(root, { recursive: true });
  for (const entry of entries) {
    const target = resolve(root, entry.path);
    if (entry.directory) {
      await mkdir(target, { recursive: true });
      continue;
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, entryData(archive, entry), { flag: "wx" });
  }
  return { bytes };
}
