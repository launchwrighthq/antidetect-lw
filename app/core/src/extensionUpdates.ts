// Web Store updates of the library (profile-extensions spec 2.9, D8, R9). A
// check claims the entry in the database first, so two core processes never
// check one entry twice. A newer version is staged, verified and moved to its
// own version folder at once, so it outlives the 1-hour stage. An update that
// adds a permission, a host permission or a content-script match waits for
// {acceptPermissions: true}.

import { conflict } from "./errors.ts";
import { addedPermissions, compareChromeVersions, readExtensionManifest, type ManifestFacts } from "./extensionManifest.ts";
import { ExtensionRefusalError } from "./extensionRefusal.ts";
import type { ExtensionStager } from "./extensionStager.ts";
import type { StagingArea } from "./extensionStaging.ts";
import { extensionFacts, type ExtensionRow, type ExtensionStore } from "./extensionStore.ts";
import type { WebStoreClient } from "./webStoreClient.ts";

export const STALE_CHECK_MS = 24 * 60 * 60 * 1000;

export interface ExtensionUpdatesDeps {
  store: ExtensionStore;
  staging: Pick<StagingArea, "remove">;
  stager: Pick<ExtensionStager, "stageStoreId">;
  webStore: Pick<WebStoreClient, "latestVersion">;
  engineChromeVersion: () => string;
  install: (id: string, version: string, packageDir: string) => Promise<void>;
  sweepFolders: () => Promise<void>;
  versionDir: (id: string, version: string) => string;
  now: () => Date;
}

export type CheckOutcome = "skipped" | "current" | "available";

export interface ExtensionUpdates {
  checkOne(id: string, options: { staleOnly: boolean }): Promise<CheckOutcome>;
  checkAll(options: { staleOnly: boolean }): Promise<void>;
  apply(id: string, options: { acceptPermissions: boolean }): Promise<void>;
}

function rowFacts(row: ExtensionRow): ManifestFacts {
  return { ...row, version: row.version, key: null, hasApp: false, hasTheme: false };
}

export function createExtensionUpdates(deps: ExtensionUpdatesDeps): ExtensionUpdates {
  const { store } = deps;

  async function stageNewer(row: ExtensionRow): Promise<CheckOutcome> {
    const staged = await deps.stager.stageStoreId(row.id);
    try {
      if (staged.refusal) throw new ExtensionRefusalError(staged.refusal);
      if (!staged.facts) throw new Error(`stage ${staged.stageId} of ${row.id} holds no manifest facts`);
      if (compareChromeVersions(staged.facts.version, row.version) <= 0) {
        store.setAvailable(row.id, null, null);
        return "current";
      }
      await deps.install(row.id, staged.facts.version, staged.packageDir);
      const added = addedPermissions(rowFacts(row), staged.facts);
      store.setAvailable(row.id, staged.facts.version, added.length > 0 ? added : null);
      return "available";
    } finally {
      await deps.staging.remove(staged.stageId);
    }
  }

  async function checkOne(id: string, options: { staleOnly: boolean }): Promise<CheckOutcome> {
    const row = store.get(id);
    if (!row || row.removedAt !== null) return "skipped";
    if (row.source !== "store") {
      throw conflict(`extension ${id} is a ${row.source} entry; it takes a new version through Replace`, {
        code: "not_store_entry",
      });
    }
    const now = deps.now();
    const staleBefore = options.staleOnly ? new Date(now.getTime() - STALE_CHECK_MS) : now;
    if (!store.claimCheck(id, now.toISOString(), staleBefore.toISOString())) return "skipped";
    const latest = await deps.webStore.latestVersion(id, row.version, deps.engineChromeVersion());
    if (latest === null) {
      store.setAvailable(id, null, null);
      return "current";
    }
    if (latest.version === row.availableVersion) return "available";
    const outcome = await stageNewer(row);
    await deps.sweepFolders();
    return outcome;
  }

  // One failed entry does not stop the others; its failure goes to the service journal.
  async function checkAll(options: { staleOnly: boolean }): Promise<void> {
    for (const row of store.list().filter((entry) => entry.source === "store")) {
      try {
        await checkOne(row.id, options);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        process.stderr.write(`update check of extension ${row.id} failed: ${reason}\n`);
      }
    }
  }

  async function apply(id: string, options: { acceptPermissions: boolean }): Promise<void> {
    const row = store.get(id);
    if (!row || row.availableVersion === null) {
      throw conflict(`extension ${id} has no available update; run Check for updates first`, { code: "no_update" });
    }
    const review = row.reviewPermissions ?? [];
    if (review.length > 0 && !options.acceptPermissions) {
      throw conflict(`version ${row.availableVersion} of ${id} adds ${review.join(", ")}; accept them to update`, {
        code: "needs_review",
        fields: { reviewPermissions: review },
      });
    }
    const facts = await readExtensionManifest(deps.versionDir(id, row.availableVersion));
    store.setVersion(id, row.availableVersion, row.version, extensionFacts(facts), deps.now().toISOString());
    await deps.sweepFolders();
  }

  return { checkOne, checkAll, apply };
}
