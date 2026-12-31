// The engines installed on this machine (engine-version-updates D11, 2.7). Each
// engine sits in <store>/<full version>/ with its engine.json; ANTIDETECT_ENGINE_PATH
// adds one more. Within one usable major only the newest point runs; an older
// point is "replaced". A major with no release file has no device data and never
// launches. With no real engine, one fake engine per release major registers, so
// tests cover two majors with no Chromium build. The list is a cache of the disk
// that any process rebuilds with rescan.

import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import { readdir, readFile, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { compareChromeVersions } from "./dataVersion.ts";
import { CHROME_VERSION, hasAutomationEndpoint, parseEngineManifest, type EngineManifest } from "./engineManifest.ts";
import { releaseFullVersion } from "./engineRelease.ts";
import { peFileVersion } from "./peVersion.ts";
import { conflict, notFound } from "./errors.ts";

export type EngineCondition = "ok" | "broken" | "no-device-data" | "replaced";

export interface InstalledEngine {
  version: string;
  major: number;
  target: string;
  source: "store" | "env";
  // null runs the fake engine.
  path: string | null;
  folder: string | null;
  // Whether the build has the automation endpoint. Absent when no engine.json says.
  automationEndpoint?: boolean;
  stableDate: string | null;
  nextStableDate: string | null;
  installedAt: string;
  condition: EngineCondition;
  problem: string | null;
}

export interface EngineStore {
  list(): InstalledEngine[];
  rescan(): Promise<InstalledEngine[]>;
  // The newest usable major at its newest point.
  latest(): InstalledEngine | null;
  // The newest usable point of the major.
  forMajor(major: number): InstalledEngine | null;
  // Deletes the folder of a store engine. The caller checks the retention rules.
  remove(version: string): Promise<void>;
}

export interface EngineStoreOptions {
  dir: string;
  envEnginePath?: string;
  releaseMajors: readonly number[];
  fakeWhenEmpty: boolean;
  // The version of a binary. Absent, readEngineVersion reads it.
  readVersion?: (binary: string) => Promise<string>;
}

export const MANIFEST_FILE = "engine.json";
const PARTIAL_SUFFIX = ".partial";
const VERSION_TIMEOUT_MS = 15_000;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function readEngineVersion(binary: string, platform: NodeJS.Platform = process.platform): Promise<string> {
  if (platform === "win32") {
    const version = peFileVersion(await readFile(binary));
    if (!version) throw new Error(`${binary} holds no Windows version resource`);
    return version;
  }
  const { stdout } = await promisify(execFile)(binary, ["--version"], { timeout: VERSION_TIMEOUT_MS });
  const match = /\d+\.\d+\.\d+\.\d+/.exec(stdout);
  if (!match) throw new Error(`${binary} --version printed "${stdout.trim()}", which holds no Chrome version`);
  return match[0];
}

function sha256Of(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("error", reject)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")));
  });
}

// A process-local cache of binary hashes, keyed by path, mtime and size.
type HashCache = Map<string, string>;

async function binaryProblem(path: string, expected: string, cache: HashCache): Promise<string | null> {
  let info;
  try {
    info = await stat(path);
  } catch (error) {
    return `the binary ${path} cannot be read (${message(error)})`;
  }
  const key = `${path}|${info.mtimeMs}|${info.size}`;
  let actual = cache.get(key);
  if (actual === undefined) {
    actual = await sha256Of(path);
    cache.set(key, actual);
  }
  return actual === expected ? null : `the binary sha256 ${actual} differs from engine.json ${expected}`;
}

function brokenFolder(folder: string, name: string, installedAt: string, problem: string): InstalledEngine {
  const major = CHROME_VERSION.test(name) ? Number(name.split(".")[0]) : 0;
  return { version: name, major, target: "unknown", source: "store", path: null, folder, stableDate: null, nextStableDate: null, installedAt, condition: "broken", problem };
}

async function readManifest(folder: string, name: string): Promise<EngineManifest> {
  const text = await readFile(join(folder, MANIFEST_FILE), "utf8").catch((error: unknown) => {
    throw new Error(`no readable ${MANIFEST_FILE} (${message(error)})`, { cause: error });
  });
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`${MANIFEST_FILE} is not JSON (${message(error)})`, { cause: error });
  }
  return parseEngineManifest(value, name);
}

async function storeEngine(dir: string, name: string, cache: HashCache): Promise<InstalledEngine> {
  const folder = join(dir, name);
  const folderInfo = await stat(folder);
  let manifest: EngineManifest;
  try {
    manifest = await readManifest(folder, name);
  } catch (error) {
    return brokenFolder(folder, name, folderInfo.mtime.toISOString(), message(error));
  }
  const path = join(folder, manifest.binary);
  const problem = await binaryProblem(path, manifest.sha256, cache);
  const installedAt = (await stat(join(folder, MANIFEST_FILE))).mtime.toISOString();
  const { version, major, target, stableDate, nextStableDate } = manifest;
  const base = { version, major, target, source: "store" as const, folder, stableDate, nextStableDate, installedAt, automationEndpoint: hasAutomationEndpoint(manifest.checks) };
  if (problem) return { ...base, path: null, condition: "broken", problem };
  return { ...base, path, condition: "ok", problem: null };
}

async function storeEngines(dir: string, cache: HashCache): Promise<InstalledEngine[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`cannot read the engine store ${dir}: ${message(error)}`, { cause: error });
  }
  const folders = entries.filter((entry) => entry.isDirectory() && !entry.name.endsWith(PARTIAL_SUFFIX));
  return Promise.all(folders.map((entry) => storeEngine(dir, entry.name, cache)));
}

// The endpoint of the env engine, from an engine.json beside its binary. A custom
// build needs no manifest, so a missing or foreign one means unknown.
async function envAutomationEndpoint(path: string, version: string): Promise<{ automationEndpoint?: boolean }> {
  const manifest = await readManifest(dirname(path), version).catch(() => null);
  return manifest?.binary === basename(path) ? { automationEndpoint: hasAutomationEndpoint(manifest.checks) } : {};
}

async function envEngine(path: string, readVersion: (binary: string) => Promise<string>): Promise<InstalledEngine> {
  const base = { target: "env", source: "env" as const, folder: null, stableDate: null, nextStableDate: null };
  let installedAt = new Date(0).toISOString();
  try {
    installedAt = (await stat(path)).mtime.toISOString();
    const version = await readVersion(path);
    if (!CHROME_VERSION.test(version)) throw new Error(`it reports version "${version}"`);
    return { ...base, ...(await envAutomationEndpoint(path, version)), version, major: Number(version.split(".")[0]), path, installedAt, condition: "ok", problem: null };
  } catch (error) {
    const problem = `ANTIDETECT_ENGINE_PATH ${path} gives no version (${message(error)})`;
    return { ...base, version: "unknown", major: 0, path: null, installedAt, condition: "broken", problem };
  }
}

function fakeEngines(releaseMajors: readonly number[], installedAt: string): InstalledEngine[] {
  return releaseMajors.map((major) => ({
    version: releaseFullVersion(major),
    major,
    target: "fake",
    source: "store",
    path: null,
    folder: null,
    stableDate: null,
    nextStableDate: null,
    installedAt,
    condition: "ok",
    problem: null,
  }));
}

function newestFirst(a: InstalledEngine, b: InstalledEngine): number {
  const bothVersions = CHROME_VERSION.test(a.version) && CHROME_VERSION.test(b.version);
  const order = bothVersions ? compareChromeVersions(b.version, a.version) : b.version.localeCompare(a.version);
  // At one version the env engine runs, as it did before the store existed.
  return order !== 0 ? order : a.source === b.source ? 0 : a.source === "env" ? -1 : 1;
}

// Marks a major with no release file, then every older point of a usable major.
export function classifyEngines(engines: readonly InstalledEngine[], releaseMajors: readonly number[]): InstalledEngine[] {
  const known = new Set(releaseMajors);
  const runs = new Set<number>();
  return [...engines].sort(newestFirst).map((engine) => {
    if (engine.condition === "broken") return engine;
    if (!known.has(engine.major)) {
      return { ...engine, condition: "no-device-data", problem: `No device data for Chrome ${engine.major}` };
    }
    if (runs.has(engine.major)) return { ...engine, condition: "replaced", problem: null };
    runs.add(engine.major);
    return { ...engine, condition: "ok", problem: null };
  });
}

export function fakeEngineList(releaseMajors: readonly number[]): InstalledEngine[] {
  return classifyEngines(fakeEngines(releaseMajors, new Date().toISOString()), releaseMajors);
}

async function scanEngines(options: EngineStoreOptions, cache: HashCache): Promise<InstalledEngine[]> {
  const found = await storeEngines(options.dir, cache);
  if (options.envEnginePath) found.push(await envEngine(options.envEnginePath, options.readVersion ?? readEngineVersion));
  if (found.length === 0 && options.fakeWhenEmpty) return fakeEngineList(options.releaseMajors);
  return classifyEngines(found, options.releaseMajors);
}

// A store over a fixed list, for a session manager that gets no store.
export function staticEngineStore(engines: readonly InstalledEngine[]): EngineStore {
  return storeOver(() => [...engines], async () => [...engines], async (version) => {
    throw removeRefusal(engines, version);
  });
}

function removeRefusal(engines: readonly InstalledEngine[], version: string): Error {
  const engine = engines.find((item) => item.version === version);
  if (!engine) return notFound(`no installed engine ${version}`);
  const what = engine.source === "env" ? "the ANTIDETECT_ENGINE_PATH engine" : "the fake test engine";
  return conflict(`engine ${version} is ${what}, which the app does not remove`, {
    code: "engine_not_removable",
    fields: { version, source: engine.source },
  });
}

function storeOver(
  current: () => InstalledEngine[],
  rescan: () => Promise<InstalledEngine[]>,
  remove: (version: string) => Promise<void>,
): EngineStore {
  const usable = () => current().filter((engine) => engine.condition === "ok");
  return {
    list: current,
    rescan,
    latest: () => usable().reduce<InstalledEngine | null>((best, engine) => (!best || engine.major > best.major ? engine : best), null),
    forMajor: (major) => usable().find((engine) => engine.major === major) ?? null,
    remove,
  };
}

export async function openEngineStore(options: EngineStoreOptions): Promise<EngineStore> {
  const cache: HashCache = new Map();
  let engines = await scanEngines(options, cache);
  const rescan = async (): Promise<InstalledEngine[]> => {
    engines = await scanEngines(options, cache);
    return [...engines];
  };
  return storeOver(() => [...engines], rescan, async (version) => {
    const engine = engines.find((item) => item.version === version && item.source === "store" && item.folder !== null);
    if (!engine?.folder) throw removeRefusal(engines, version);
    await rm(engine.folder, { recursive: true, force: true });
    await rescan();
  });
}
