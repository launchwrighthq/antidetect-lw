// Download the engine, the font store and the core bundle from the public releases into a cache
// folder, check them against SHA256SUMS and unpack them (public-open-source spec 2.7). The Python
// client installer.py does the same with the same pins and folder layout.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, statSync } from "node:fs";
import { mkdir, readFile, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { Readable } from "node:stream";
import { finished, pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { AntidetectError } from "./errors.ts";
import { isRecord } from "./values.ts";

export const RELEASE_URL = "https://github.com/launchwrighthq/antidetect-lw/releases/download";
// The release files this client version runs. The Python client pins the same values.
export const ENGINE_VERSION = "159.0.8154.58";
export const FONTS_COMMIT = "998abfec262a2efaef3295828e3d16efecd97916";
export const CORE_VERSION = "0.1.0";

export const CACHE_ENV = "ANTIDETECT_LW_CACHE";
export const RELEASE_URL_ENV = "ANTIDETECT_LW_RELEASE_URL";
// tools/build-core-bundle.sh writes it at the bundle root; tools/font-store.py release-pack writes
// the font note <tag>.json, which lists the parts in order.
export const CORE_MANIFEST = "bundle.json";
const SUMS = "SHA256SUMS";
const ENGINE_MANIFEST = "engine.json";
const TARGETS: Readonly<Record<string, string>> = {
  "linux x64": "linux-x64",
  "darwin arm64": "mac-arm64",
  "win32 x64": "windows-x64",
};

export interface InstallOptions {
  cacheDir?: string;
  target?: string;
  engineVersion?: string;
  fontsCommit?: string;
  coreVersion?: string;
}

/** The unpacked files of one install. downloaded names each file this run fetched. */
export interface Installation {
  engine: string;
  fonts: string;
  core: string;
  downloaded: string[];
}

/** The release target of this machine, such as linux-x64. */
export function platformTarget(platform: string = process.platform, arch: string = process.arch): string {
  const target = TARGETS[`${platform} ${arch}`];
  if (target === undefined) {
    const known = [...new Set(Object.values(TARGETS))].sort().join(", ");
    throw new AntidetectError("unsupported_platform", `no engine release for ${platform} ${arch}; the targets are ${known}`);
  }
  return target;
}

/** cacheDir, else $ANTIDETECT_LW_CACHE, else ~/.cache/antidetect-lw. */
export function cacheRoot(cacheDir?: string): string {
  return resolve(cacheDir || process.env[CACHE_ENV] || join(homedir(), ".cache", "antidetect-lw"));
}

/** Download and unpack the engine, the font store and the core bundle. A part that is already in
 * the cache is not downloaded again. */
export async function install(options: InstallOptions = {}): Promise<Installation> {
  const root = cacheRoot(options.cacheDir);
  const target = options.target ?? platformTarget();
  const engineVersion = options.engineVersion ?? ENGINE_VERSION;
  const fontsCommit = options.fontsCommit ?? FONTS_COMMIT;
  const coreVersion = options.coreVersion ?? CORE_VERSION;
  const fetcher = new Fetcher((process.env[RELEASE_URL_ENV] || RELEASE_URL).replace(/\/+$/, ""));
  const engineTag = `engine-v${engineVersion}`;
  const engineDir = await ensure(join(root, "engines", engineVersion), engineTag, fetcher,
    (sums) => [listed(sums, `antidetect-engine-${engineVersion}-${target}.tar.gz`)],
    async (files, dest) => {
      await extract(files[0]!, dest);
      // The manifest is a release file beside the tarball, newer than any copy inside it.
      await fetcher.toFile(engineTag, `engine-${target}.json`, join(dest, ENGINE_MANIFEST));
    });
  const fontsTag = `fonts-${fontsCommit}`;
  const fonts = await ensure(join(root, "fonts", fontsCommit), fontsTag, fetcher,
    (sums) => [...sums.keys()].sort(), (files, dest) => unpackParts(files, dest, `${fontsTag}.json`));
  const bundle = `antidetect-lw-core-${coreVersion}-${target}`;
  const coreDir = await ensure(join(root, "core", coreVersion), `core-v${coreVersion}`, fetcher,
    (sums) => [listed(sums, `${bundle}.tar.gz`)],
    (files, dest) => extract(files[0]!, dest));
  const core = join(coreDir, bundle);
  if (!existsSync(join(core, CORE_MANIFEST))) throw new AntidetectError("bad_release", `the core bundle ${core} has no ${CORE_MANIFEST}`);
  return { engine: await engineBinary(engineDir), fonts, core, downloaded: fetcher.downloaded };
}

class Fetcher {
  readonly downloaded: string[] = [];

  constructor(private readonly base: string) {}

  /** Stream one release file to dest and return its sha256. */
  async toFile(tag: string, name: string, dest: string): Promise<string> {
    const url = `${this.base}/${tag}/${name}`;
    let response: Response;
    try {
      response = await fetch(url);
    } catch (error) {
      throw new AntidetectError("download_failed", `GET ${url}: ${describe(error)}`, null, { cause: error });
    }
    if (!response.ok || response.body === null) {
      throw new AntidetectError("download_failed", `GET ${url} answered ${response.status}`, response.status);
    }
    const hash = createHash("sha256");
    try {
      await pipeline(Readable.fromWeb(response.body), async function* (source: AsyncIterable<Buffer>) {
        for await (const chunk of source) {
          hash.update(chunk);
          yield chunk;
        }
      }, createWriteStream(dest));
    } catch (error) {
      throw new AntidetectError("download_failed", `GET ${url}: ${describe(error)}`, null, { cause: error });
    }
    this.downloaded.push(`${tag}/${name}`);
    return hash.digest("hex");
  }
}

/** Fill final from the release tag once. Another process may finish the same folder first. */
async function ensure(
  final: string,
  tag: string,
  fetcher: Fetcher,
  wanted: (sums: Map<string, string>) => string[],
  unpack: (files: string[], dest: string) => Promise<void>,
): Promise<string> {
  if (isDirectory(final)) return final;
  const work = `${final}.download-${process.pid}`;
  const partial = `${final}.partial-${process.pid}`;
  await rm(work, { recursive: true, force: true });
  await rm(partial, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  await mkdir(partial, { recursive: true });
  try {
    await fetcher.toFile(tag, SUMS, join(work, SUMS));
    const sums = parseSums(await readFile(join(work, SUMS), "utf8"), tag);
    const files: string[] = [];
    for (const name of wanted(sums)) {
      const actual = await fetcher.toFile(tag, name, join(work, name));
      if (actual !== sums.get(name)) {
        throw new AntidetectError("checksum_mismatch", `${tag}/${name} has sha256 ${actual}, and ${SUMS} says ${sums.get(name)}`);
      }
      files.push(join(work, name));
    }
    await unpack(files, partial);
    try {
      await rename(partial, final);
    } catch (error) {
      if (!isDirectory(final)) throw error;
    }
  } finally {
    await rm(work, { recursive: true, force: true });
    await rm(partial, { recursive: true, force: true });
  }
  return final;
}

function parseSums(text: string, tag: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const match = /^([0-9a-fA-F]{64}) [ *]?(\S.*)$/.exec(line.trimEnd());
    const name = match?.[2];
    if (!match || !name || /[/\\]/.test(name) || name.startsWith(".")) {
      throw new AntidetectError("bad_release", `${tag}/${SUMS} has a bad line: ${JSON.stringify(line.slice(0, 200))}`);
    }
    sums.set(name, match[1]!.toLowerCase());
  }
  if (sums.size === 0) throw new AntidetectError("bad_release", `${tag}/${SUMS} lists no file`);
  return sums;
}

function listed(sums: Map<string, string>, name: string): string {
  if (!sums.has(name)) throw new AntidetectError("bad_release", `${SUMS} has no line for ${name}`);
  return name;
}

/** The system tar (GNU tar, or bsdtar on macOS and Windows) detects the compression itself. */
async function extract(archive: string, dest: string): Promise<void> {
  try {
    await promisify(execFile)("tar", ["-xf", archive, "-C", dest]);
  } catch (error) {
    throw new AntidetectError("bad_release", `tar could not unpack ${archive}: ${describe(error)}`, null, { cause: error });
  }
}

/** The font release splits one tar archive into parts. The note lists them in order. */
async function unpackParts(files: string[], dest: string, noteName: string): Promise<void> {
  const folder = dirname(files[0]!);
  let parts: string[];
  try {
    const note: unknown = JSON.parse(await readFile(join(folder, noteName), "utf8"));
    const listedParts = isRecord(note) && Array.isArray(note.parts) ? note.parts : [];
    parts = listedParts.map((part: unknown) => {
      if (!isRecord(part) || typeof part.file !== "string") throw new Error(`a part entry is ${JSON.stringify(part)}`);
      return join(folder, part.file);
    });
  } catch (error) {
    throw new AntidetectError("bad_release", `the font note ${noteName} is unusable: ${describe(error)}`, null, { cause: error });
  }
  if (parts.length === 0 || parts.some((part) => !files.includes(part))) {
    throw new AntidetectError("bad_release", `${noteName} names a part that ${SUMS} lacks`);
  }
  const joined = join(folder, "fonts.tar.gz");
  const out = createWriteStream(joined);
  for (const part of parts) await pipeline(createReadStream(part), out, { end: false });
  out.end();
  await finished(out);
  await extract(joined, dest);
}

async function engineBinary(engineDir: string): Promise<string> {
  const manifestPath = join(engineDir, ENGINE_MANIFEST);
  const manifest: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
  const binary = isRecord(manifest) ? manifest.binary : undefined;
  if (typeof binary !== "string" || binary === "") throw new AntidetectError("bad_release", `${manifestPath} names no binary`);
  const path = resolve(engineDir, binary);
  const inside = relative(engineDir, path);
  if (inside.startsWith("..") || !existsSync(path) || !statSync(path).isFile()) {
    throw new AntidetectError("bad_release", `the engine binary ${path} is not in ${engineDir}`);
  }
  return path;
}

function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message} (${error.cause.message})` : error.message;
}
