// Copies an unpacked extension folder into a stage (profile-extensions spec 2.6). The copy keeps a
// later edit of the source folder out of the library. The walk checks every entry before the
// first copy, so a refused folder writes nothing.

import { copyFile, lstat, mkdir, readdir } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { ExtensionInputError, ExtensionRefusalError, refusals } from "./extensionRefusal.ts";
import { ARCHIVE_LIMITS, type ArchiveLimits } from "./zipArchive.ts";

interface FolderEntry {
  relativePath: string;
  directory: boolean;
}

async function statOrNull(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function walk(root: string, limits: ArchiveLimits): Promise<{ entries: FolderEntry[]; bytes: number }> {
  const entries: FolderEntry[] = [];
  let bytes = 0;
  const pending = [root];
  while (pending.length > 0) {
    const dir = pending.pop() as string;
    for (const dirent of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, dirent.name);
      const relativePath = relative(root, path);
      if (dirent.isSymbolicLink()) throw new ExtensionRefusalError(refusals.unsafeArchive(`symlink ${relativePath}`));
      if (dirent.isDirectory()) {
        entries.push({ relativePath, directory: true });
        pending.push(path);
      } else if (dirent.isFile()) {
        bytes += (await lstat(path)).size;
        if (bytes > limits.maxUnpackedBytes) {
          throw new ExtensionRefusalError(refusals.tooLarge("unpacked", limits.maxUnpackedBytes));
        }
        entries.push({ relativePath, directory: false });
      } else {
        throw new ExtensionRefusalError(refusals.unsafeArchive(`special file ${relativePath}`));
      }
    }
  }
  return { entries, bytes };
}

export async function copyExtensionFolder(
  source: string,
  destDir: string,
  limits: ArchiveLimits = ARCHIVE_LIMITS,
): Promise<{ bytes: number }> {
  if (!isAbsolute(source)) throw new ExtensionInputError(`The folder path must be absolute: ${source}`);
  const sourceStat = await statOrNull(source);
  if (!sourceStat?.isDirectory()) throw new ExtensionInputError(`No folder at ${source}`);
  const { entries, bytes } = await walk(source, limits);
  if (!entries.some((entry) => entry.relativePath === "manifest.json" && !entry.directory)) {
    throw new ExtensionRefusalError(refusals.noManifest("The folder has no manifest.json at its top."));
  }
  await mkdir(destDir, { recursive: true });
  for (const entry of entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath))) {
    const target = join(destDir, entry.relativePath);
    if (entry.directory) await mkdir(target, { recursive: true });
    else await copyFile(join(source, entry.relativePath), target);
  }
  return { bytes };
}
