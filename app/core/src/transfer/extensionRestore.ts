// The extensions of a restore (profile-backup-transfer spec 2.5 and 2.12,
// profile-extensions spec 2.4 and 2.11). An entry the library lacks comes from
// its archived version folder. An entry the library holds stays as it is, at its
// own version, because the library keeps one entry per id. The profile's own rows
// come back, and an inherited extension that the target does not give through
// All profiles or the group becomes an on row, so the launch set equals the source's.

import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "@antidetect/profiles";
import { unprocessable } from "../errors.ts";
import { EXTENSION_ID_PATTERN, extensionIdFromPublicKey } from "../extensionId.ts";
import { readExtensionManifest } from "../extensionManifest.ts";
import { extensionFacts, ExtensionStore, type ExtensionFacts } from "../extensionStore.ts";
import type { ArchivedExtension, ArchivedExtensions } from "./archiveManifest.ts";
import { extensionVersionDir } from "./extensionArchive.ts";

export interface AddedExtension {
  entry: ArchivedExtension;
  facts: ExtensionFacts;
}

export interface PlacedExtensions {
  rollback(): Promise<void>;
}

const VERSION_PATTERN = /^\d{1,9}(\.\d{1,9}){0,3}$/;

function damaged(message: string): Error {
  return unprocessable(`the archive ${message}`, { code: "archive_damaged" });
}

// The id and version name folders, so the manifest check runs before any path use.
export function checkArchivedExtensions(extensions: ArchivedExtensions | null): void {
  if (extensions === null) return;
  if (!Array.isArray(extensions.launchSet) || !Array.isArray(extensions.profileRows)) throw damaged("manifest has a broken extension list");
  for (const entry of extensions.launchSet) {
    if (!EXTENSION_ID_PATTERN.test(String(entry.id)) || !VERSION_PATTERN.test(String(entry.version))) {
      throw damaged(`manifest names the extension ${JSON.stringify(entry.id)} at version ${JSON.stringify(entry.version)}`);
    }
  }
}

// The archived entries this library lacks, with the facts of their staged folders.
export async function addedExtensions(db: Db, extensions: ArchivedExtensions | null, stagedDir: string): Promise<AddedExtension[]> {
  const store = new ExtensionStore(db);
  const added: AddedExtension[] = [];
  for (const entry of extensions?.launchSet ?? []) {
    if (store.get(entry.id) !== null) continue;
    const facts = await readExtensionManifest(extensionVersionDir(stagedDir, entry.id, entry.version));
    const keyId = facts.key === null ? null : extensionIdFromPublicKey(Buffer.from(facts.key, "base64"));
    if (facts.version !== entry.version || keyId !== entry.id) {
      throw damaged(`folder of extension ${entry.id} ${entry.version} holds ${String(keyId)} ${facts.version}`);
    }
    added.push({ entry, facts: extensionFacts(facts) });
  }
  return added;
}

// Runs inside the rows transaction, after the profile row exists.
export function writeExtensionRows(
  db: Db,
  input: { extensions: ArchivedExtensions | null; added: AddedExtension[]; profileId: string; groupId: string | null },
): void {
  if (input.extensions === null) return;
  const store = new ExtensionStore(db);
  const now = new Date().toISOString();
  for (const { entry, facts } of input.added) store.insert(entry.id, entry.source, entry.version, facts, now);
  const live = (id: string): boolean => store.get(id)?.removedAt === null;
  const own = new Set<string>();
  for (const row of input.extensions.profileRows) {
    if (!live(row.extensionId)) continue;
    store.setProfileState(input.profileId, row.extensionId, row.state);
    own.add(row.extensionId);
  }
  const inherited = new Set(store.inheritedIds(input.groupId));
  for (const entry of input.extensions.launchSet) {
    if (entry.origin === "group" && !inherited.has(entry.id) && !own.has(entry.id) && live(entry.id)) {
      store.setProfileState(input.profileId, entry.id, "on");
    }
  }
}

async function removeIfEmpty(dir: string): Promise<void> {
  if ((await readdir(dir)).length === 0) await rm(dir, { recursive: true, force: true });
}

// Moves the staged version folders of the added entries into the library. A
// leftover folder that no row named goes first, as in the library's own install.
export async function placeExtensionFolders(stagedDir: string, libraryDir: string, added: AddedExtension[]): Promise<PlacedExtensions> {
  const placed: Array<{ id: string; target: string }> = [];
  const rollback = async (): Promise<void> => {
    for (const { id, target } of placed.reverse()) {
      await rm(target, { recursive: true, force: true });
      await removeIfEmpty(join(libraryDir, id));
    }
  };
  try {
    for (const { entry } of added) {
      const target = extensionVersionDir(libraryDir, entry.id, entry.version);
      await mkdir(join(libraryDir, entry.id), { recursive: true });
      await rm(target, { recursive: true, force: true });
      await rename(extensionVersionDir(stagedDir, entry.id, entry.version), target);
      placed.push({ id: entry.id, target });
    }
  } catch (error) {
    await rollback();
    throw error;
  }
  return { rollback };
}
