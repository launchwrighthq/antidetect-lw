// Session files in a user-data-dir and their hashes. The left-out list is the
// one of profile-backup-transfer spec 2.5 (D4): those paths never travel. The
// cookie, password and Local State files change on another install (its D5),
// so the hash comparison of R204 leaves them out too.
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";

const LEFT_OUT_ANY_LEVEL = new Set([
  "GPUCache",
  "ShaderCache",
  "GrShaderCache",
  "GraphiteDawnCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
]);
const LEFT_OUT_TOP = new Set([
  "Crashpad",
  "SingletonLock",
  "SingletonSocket",
  "SingletonCookie",
  "Dictionaries",
  "antidetect-fonts",
  "fonts.conf",
  "antidetect-font-set.json",
  "antidetect-fontconfig-cache",
]);
const LEFT_OUT_DEFAULT = new Set(["Cache", "Code Cache"]);
const CROSS_INSTALL = new Set([
  "Local State",
  "Default/Cookies",
  "Default/Cookies-journal",
  "Default/Login Data",
  "Default/Login Data-journal",
  "Default/Login Data For Account",
  "Default/Login Data For Account-journal",
]);

export function isLeftOut(path: string): boolean {
  const parts = path.split("/");
  if (parts.some((part) => LEFT_OUT_ANY_LEVEL.has(part))) return true;
  if (LEFT_OUT_TOP.has(parts[0]!) || parts[0]!.startsWith("BrowserMetrics")) return true;
  return parts[0] === "Default" && parts.length > 1 && LEFT_OUT_DEFAULT.has(parts[1]!);
}

function isCompared(path: string): boolean {
  return !isLeftOut(path) && !CROSS_INSTALL.has(path);
}

async function put(root: string, path: string, data: Buffer | string): Promise<void> {
  const target = join(root, ...path.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, data);
}

// The files a browser session leaves: site storage, history and preferences
// that travel, and caches and locks that stay. tag makes each call distinct.
export async function writeSessionFiles(userDataDir: string, tag: string): Promise<void> {
  await put(userDataDir, "Default/Preferences", JSON.stringify({ session: tag, homepage: "https://example.test/" }));
  await put(userDataDir, "Default/History", randomBytes(48 * 1024));
  await put(userDataDir, "Default/Bookmarks", JSON.stringify({ roots: { bookmark_bar: { name: tag } } }));
  await put(userDataDir, "Default/Local Storage/leveldb/000003.log", randomBytes(16 * 1024));
  await put(userDataDir, `Default/IndexedDB/https_example.test_0.indexeddb.leveldb/${tag}.log`, randomBytes(8 * 1024));
  await put(userDataDir, "Default/Cache/Cache_Data/data_0", randomBytes(32 * 1024));
  await put(userDataDir, "Default/Code Cache/js/index", randomBytes(4 * 1024));
  await put(userDataDir, "GPUCache/data_1", randomBytes(4 * 1024));
  await put(userDataDir, "SingletonCookie", tag);
}

export async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}

// sha256 per relative path of every file that travels and keeps its bytes.
export async function travelHashes(root: string): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  for (const path of await listFiles(root)) {
    if (!isCompared(path)) continue;
    hashes[path] = createHash("sha256").update(await readFile(join(root, path))).digest("hex");
  }
  return hashes;
}
