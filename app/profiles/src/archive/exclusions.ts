// The left-out rules of spec section 2.5: one list, one place. A rule id is the
// path pattern itself, so the manifest names what an export left out in terms a
// later version still reads. listKeptFiles walks a user-data-dir with them and
// is also the size estimate of the export dialog.

import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

export interface ExclusionRule {
  id: string;
  description: string;
}

interface MatchingRule extends ExclusionRule {
  // The path segments relative to the user-data-dir, top folder first.
  matches(segments: readonly string[]): boolean;
}

const GPU_CACHES = ["GPUCache", "ShaderCache", "GrShaderCache", "GraphiteDawnCache", "DawnGraphiteCache", "DawnWebGPUCache"];

function topLevel(name: string, description: string): MatchingRule {
  return { id: name, description, matches: (segments) => segments[0] === name };
}

function underDefault(name: string, description: string): MatchingRule {
  return {
    id: `Default/${name}`,
    description,
    matches: (segments) => segments[0] === "Default" && segments[1] === name,
  };
}

function topOrDefault(name: string, description: string): MatchingRule {
  return {
    id: name,
    description,
    matches: (segments) => segments[0] === name || (segments[0] === "Default" && segments[1] === name),
  };
}

const RULES: readonly MatchingRule[] = [
  underDefault("Cache", "The HTTP cache"),
  underDefault("Code Cache", "The V8 code cache"),
  ...GPU_CACHES.map((name) => topOrDefault(name, "A GPU cache, host-specific")),
  topLevel("Crashpad", "Crash reports"),
  {
    id: "BrowserMetrics*",
    description: "Metrics data",
    matches: (segments) => segments[0]?.startsWith("BrowserMetrics") === true,
  },
  topLevel("SingletonLock", "A process lock"),
  topLevel("SingletonSocket", "A process lock"),
  topLevel("SingletonCookie", "A process lock"),
  topLevel("Dictionaries", "Spell-check files that Chromium downloads again"),
  topLevel("antidetect-fonts", "Font links the core writes at each launch"),
  topLevel("fonts.conf", "The fontconfig file the core writes at each launch"),
  topLevel("antidetect-font-set.json", "The font set the core writes at each launch"),
  topLevel("antidetect-fontconfig-cache", "The fontconfig cache of the launch font set"),
  topLevel("proxy-routes.json", "The proxy routes of a running browser"),
];

export const EXCLUSION_RULES: readonly ExclusionRule[] = RULES.map(({ id, description }) => ({ id, description }));

export function excludedBy(relPath: string): string | null {
  const segments = relPath.split("/").filter((segment) => segment !== "");
  return RULES.find((rule) => rule.matches(segments))?.id ?? null;
}

export interface KeptFile {
  // The path relative to the user-data-dir, with forward slashes.
  path: string;
  size: number;
  mtimeMs: number;
}

export interface KeptFiles {
  files: KeptFile[];
  totalFileSize: number;
  appliedRules: string[];
}

function vanished(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

// Regular files and folders only: a symbolic link or a special file stays out.
// exclude names the rule that leaves a path out, or null to keep it. A file or
// a folder under root that vanishes during the walk is left out: a running
// browser deletes temporary files at any time (live-backup spec 2.2).
async function walkFiles(root: string, exclude: (relPath: string) => string | null, applied: Set<string>): Promise<KeptFile[]> {
  const files: KeptFile[] = [];
  const walk = async (relDir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(join(root, relDir), { withFileTypes: true });
    } catch (error) {
      if (relDir !== "" && vanished(error)) return;
      throw error;
    }
    for (const entry of entries) {
      const relPath = relDir === "" ? entry.name : `${relDir}/${entry.name}`;
      const rule = exclude(relPath);
      if (rule !== null) {
        applied.add(rule);
        continue;
      }
      if (!entry.isFile() && !entry.isDirectory()) continue;
      if (entry.isDirectory()) {
        await walk(relPath);
        continue;
      }
      let info;
      try {
        info = await stat(join(root, relPath));
      } catch (error) {
        if (vanished(error)) continue;
        throw error;
      }
      files.push({ path: relPath, size: info.size, mtimeMs: info.mtimeMs });
    }
  };
  await walk("");
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export async function listKeptFiles(userDataDir: string): Promise<KeptFiles> {
  const applied = new Set<string>();
  const files = await walkFiles(userDataDir, excludedBy, applied);
  const appliedRules = EXCLUSION_RULES.map((rule) => rule.id).filter((id) => applied.has(id));
  return { files, totalFileSize: files.reduce((sum, file) => sum + file.size, 0), appliedRules };
}

// Every regular file under dir, with no left-out rule: an extension version folder.
export async function listTreeFiles(dir: string): Promise<KeptFile[]> {
  return walkFiles(dir, () => null, new Set());
}
