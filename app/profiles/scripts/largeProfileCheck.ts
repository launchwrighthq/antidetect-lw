// The large profile check of spec row R1. It generates a user-data-dir of
// --size-mib (default 1024) in a temp folder, exports and extracts it, each in
// a child process, and prints the peak RSS of each. It exits 1 when a peak
// passes 300 MB. Run it with `pnpm --filter @antidetect/profiles check:large`.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { finished } from "node:stream/promises";
import { extractProfileArchive } from "../src/archive/archiveReader.ts";
import { writeProfileArchive } from "../src/archive/archiveWriter.ts";
import { listKeptFiles } from "../src/archive/exclusions.ts";
import type { ArchiveKey } from "../src/archive/header.ts";

const RSS_LIMIT_BYTES = 300 * 1000 * 1000;
const MIB = 1024 * 1024;
const BIG_FILE_BYTES = 4 * MIB;
const SMALL_FILE_BYTES = 4096;
const SMALL_FILES = 1024;
const key: ArchiveKey = { kind: "passphrase", passphrase: "large profile check passphrase" };

interface ChildReport {
  mode: string;
  peakRssBytes: number;
  seconds: number;
  detail: Record<string, number>;
}

async function writeFileFrom(path: string, block: Buffer, size: number): Promise<void> {
  const out = createWriteStream(path);
  for (let written = 0; written < size; written += block.length) {
    if (!out.write(block.subarray(0, Math.min(block.length, size - written)))) {
      await new Promise((resolve) => out.once("drain", resolve));
    }
  }
  out.end();
  await finished(out);
}

// Half the big files repeat text that gzip shrinks, half are random bytes.
async function generate(userData: string, sizeMib: number): Promise<void> {
  const random = randomBytes(MIB);
  const text = Buffer.from("leveldb record key=value; ".repeat(Math.ceil(MIB / 26)).slice(0, MIB));
  const smallTotal = SMALL_FILES * SMALL_FILE_BYTES;
  const bigCount = Math.floor((sizeMib * MIB - smallTotal) / BIG_FILE_BYTES);
  await mkdir(join(userData, "Default", "Service Worker", "CacheStorage"), { recursive: true });
  await mkdir(join(userData, "Default", "IndexedDB"), { recursive: true });
  for (let index = 0; index < bigCount; index += 1) {
    const block = index % 2 === 0 ? random : text;
    await writeFileFrom(join(userData, "Default", "Service Worker", "CacheStorage", `entry-${index}`), block, BIG_FILE_BYTES);
  }
  for (let index = 0; index < SMALL_FILES; index += 1) {
    await writeFileFrom(join(userData, "Default", "IndexedDB", `small-${index}.ldb`), random.subarray(index, index + SMALL_FILE_BYTES), SMALL_FILE_BYTES);
  }
}

async function runChild(mode: string, from: string, to: string): Promise<void> {
  const started = performance.now();
  const detail: Record<string, number> = {};
  if (mode === "export") {
    const { size } = await writeProfileArchive({ manifest: { check: "R1" }, secrets: null, cookies: [], userDataDir: from }, key, to);
    detail.archiveBytes = size;
  } else {
    const result = await extractProfileArchive(createReadStream(from), () => key, to);
    detail.fileCount = result.fileCount;
  }
  const report: ChildReport = {
    mode,
    peakRssBytes: process.resourceUsage().maxRSS * 1024,
    seconds: (performance.now() - started) / 1000,
    detail,
  };
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

function child(mode: string, from: string, to: string): ChildReport {
  const output = execFileSync(process.execPath, [fileURLToPath(import.meta.url), mode, from, to], { encoding: "utf8" });
  return JSON.parse(output.trim().split("\n").at(-1)!) as ChildReport;
}

async function main(): Promise<void> {
  const sizeArg = process.argv.indexOf("--size-mib");
  const sizeMib = sizeArg > 0 ? Number(process.argv[sizeArg + 1]) : 1024;
  if (!Number.isInteger(sizeMib) || sizeMib < 8) throw new Error(`--size-mib needs a whole number of 8 or more, not ${process.argv[sizeArg + 1]}`);
  const root = await mkdtemp(join(tmpdir(), "profiles-large-check-"));
  try {
    const userData = join(root, "user-data");
    await generate(userData, sizeMib);
    const kept = await listKeptFiles(userData);
    const archive = join(root, "large.adprofile");
    const exported = child("export", userData, archive);
    const extracted = child("extract", archive, join(root, "staging"));
    const restored = await listKeptFiles(join(root, "staging"));
    if (restored.totalFileSize !== kept.totalFileSize) {
      throw new Error(`the restore holds ${restored.totalFileSize} bytes, the source ${kept.totalFileSize}`);
    }
    const mb = (bytes: number): string => (bytes / 1e6).toFixed(1);
    console.log(`date ${new Date().toISOString()}, profile ${mb(kept.totalFileSize)} MB in ${kept.files.length} files`);
    console.log(`archive ${mb((await stat(archive)).size)} MB`);
    for (const report of [exported, extracted]) {
      console.log(`${report.mode}: peak RSS ${mb(report.peakRssBytes)} MB, ${report.seconds.toFixed(1)} s`);
    }
    const over = [exported, extracted].filter((report) => report.peakRssBytes >= RSS_LIMIT_BYTES);
    if (over.length > 0) {
      console.error(`peak RSS passes ${mb(RSS_LIMIT_BYTES)} MB in ${over.map((report) => report.mode).join(" and ")}`);
      process.exitCode = 1;
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const [mode, from, to] = process.argv.slice(2);
if ((mode === "export" || mode === "extract") && from !== undefined && to !== undefined) await runChild(mode, from, to);
else await main();
