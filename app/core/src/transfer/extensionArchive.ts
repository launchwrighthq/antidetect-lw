// The extensions an archive carries (profile-backup-transfer spec 2.5,
// profile-extensions spec 2.11). The manifest holds the profile's launch set and
// its own on and off rows. The tar holds the library version folder of each
// launch-set entry, so another install can add the entries it lacks.

import { join } from "node:path";
import { listTreeFiles, type ArchiveTree, type BrowserProfile, type Db } from "@antidetect/profiles";
import { ExtensionStore } from "../extensionStore.ts";
import { launchSet } from "../launchSet.ts";
import type { ArchivedExtensions } from "./archiveManifest.ts";

export interface ExtensionParts {
  extensions: ArchivedExtensions;
  trees: ArchiveTree[];
  // The bytes of every file in trees.
  treeSize: number;
}

// <dataDir>/extensions (profile-extensions spec 2.4).
export function extensionLibraryDir(dataRoot: string): string {
  return join(dataRoot, "extensions");
}

export function extensionVersionDir(libraryDir: string, id: string, version: string): string {
  return join(libraryDir, id, version);
}

// The list of GET /api/profiles/:id/extensions: the launch set with its origin.
// An inherited entry, from All profiles or the group, is origin "group".
function archivedExtensions(store: ExtensionStore, profile: Pick<BrowserProfile, "id" | "groupId">): ArchivedExtensions {
  const rows = store.profileRows(profile.id);
  const own = new Map(rows.map((row) => [row.extensionId, row.state]));
  return {
    launchSet: launchSet(store.inheritedIds(profile.groupId), rows).map((id) => {
      const entry = store.get(id);
      if (!entry) throw new Error(`extension ${id} of profile ${profile.id} has no library row`);
      return { id, name: entry.name, version: entry.version, source: entry.source, origin: own.get(id) === "on" ? "profile" : "group" };
    }),
    profileRows: rows.flatMap((row) => (row.state === null ? [] : [{ extensionId: row.extensionId, state: row.state }])),
  };
}

async function versionTree(libraryDir: string, id: string, version: string): Promise<ArchiveTree> {
  const dir = extensionVersionDir(libraryDir, id, version);
  try {
    return { prefix: `${id}/${version}`, dir, files: await listTreeFiles(dir) };
  } catch (error) {
    throw new Error(`the library folder ${dir} of extension ${id} cannot be read, so the archive cannot carry it`, { cause: error });
  }
}

export async function extensionParts(db: Db, dataRoot: string, profile: Pick<BrowserProfile, "id" | "groupId">): Promise<ExtensionParts> {
  const extensions = archivedExtensions(new ExtensionStore(db), profile);
  const libraryDir = extensionLibraryDir(dataRoot);
  const trees: ArchiveTree[] = [];
  for (const entry of extensions.launchSet) trees.push(await versionTree(libraryDir, entry.id, entry.version));
  const treeSize = trees.reduce((sum, tree) => sum + tree.files.reduce((size, file) => size + file.size, 0), 0);
  return { extensions, trees, treeSize };
}
