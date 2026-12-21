// Stages and verifies a library add from the three sources of profile-extensions spec 2.6. Store
// and .crx sources write the CRX3 developer key as manifest `key` (D2). A refusal is recorded in
// stage.json and returned. Input errors and download failures throw, and remove the stage.

import { readCrx3 } from "./crx3.ts";
import { EXTENSION_ID_PATTERN } from "./extensionId.ts";
import { writeManifestKey } from "./extensionKey.ts";
import {
  checkManifest,
  extensionReach,
  readExtensionManifest,
  type ExtensionReach,
  type ExtensionRisk,
  type ExtensionWarning,
  type ManifestFacts,
} from "./extensionManifest.ts";
import { ExtensionInputError, ExtensionRefusalError, refusals, type ExtensionRefusal } from "./extensionRefusal.ts";
import type { StageHandle, StagingArea } from "./extensionStaging.ts";
import { copyExtensionFolder } from "./folderSource.ts";
import { parseStoreRef } from "./storeRef.ts";
import type { WebStoreClient } from "./webStoreClient.ts";
import { ARCHIVE_LIMITS, unpackZip } from "./zipArchive.ts";

export type ExtensionSource = "store" | "crx" | "folder";

export interface StagedPackage {
  stageId: string;
  source: ExtensionSource;
  id: string | null;
  facts: ManifestFacts | null;
  reach: ExtensionReach | null;
  warnings: ExtensionWarning[];
  // Each risk needs its code in the acceptRisks of the commit.
  risks: ExtensionRisk[];
  refusal: ExtensionRefusal | null;
  packageDir: string;
}

export interface ExtensionStager {
  stageStore(ref: string): Promise<StagedPackage>;
  stageStoreId(id: string): Promise<StagedPackage>;
  stageCrx(bytes: Buffer): Promise<StagedPackage>;
  stageFolder(path: string): Promise<StagedPackage>;
  // The StagedPackage that a stage recorded, or null when the stage is gone or expired.
  readStaged(stageId: string): Promise<StagedPackage | null>;
}

export interface ExtensionStagerOptions {
  staging: StagingArea;
  webStore: WebStoreClient;
  engineChromeVersion: () => string;
  publisherKeyHash?: Buffer;
}

// Fills the stage's package folder and returns the CRX3 developer key, or null for a folder.
type FillPackage = (stage: StageHandle, known: { id: string | null }) => Promise<Buffer | null>;

export function createExtensionStager(options: ExtensionStagerOptions): ExtensionStager {
  const { staging, webStore, engineChromeVersion, publisherKeyHash } = options;

  const record = async (staged: StagedPackage): Promise<StagedPackage> => {
    await staging.writeMeta(staged.stageId, { staged });
    return staged;
  };

  const stage = async (source: ExtensionSource, fill: FillPackage): Promise<StagedPackage> => {
    const handle = await staging.create();
    const known: { id: string | null } = { id: null };
    const base = { stageId: handle.stageId, source, packageDir: handle.packageDir };
    try {
      const publicKey = await fill(handle, known);
      known.id = await writeManifestKey(handle.packageDir, publicKey);
      const facts = await readExtensionManifest(handle.packageDir);
      const { refusal, warnings, risks } = checkManifest(facts, engineChromeVersion());
      return await record({ ...base, id: known.id, facts, reach: extensionReach(facts), warnings, risks, refusal });
    } catch (error) {
      if (error instanceof ExtensionRefusalError) {
        return record({ ...base, id: known.id, facts: null, reach: null, warnings: [], risks: [], refusal: error.refusal });
      }
      await staging.remove(handle.stageId);
      throw error;
    }
  };

  const unpackCrx = async (stage: StageHandle, bytes: Buffer, requirePublisherProof: boolean) => {
    if (bytes.length > ARCHIVE_LIMITS.maxPackageBytes) {
      throw new ExtensionRefusalError(refusals.tooLarge("package", ARCHIVE_LIMITS.maxPackageBytes));
    }
    const crx = readCrx3(bytes, { requirePublisherProof, publisherKeyHash });
    await unpackZip(crx.archive, stage.packageDir);
    return crx;
  };

  const stageStoreId = (id: string): Promise<StagedPackage> => {
    if (!EXTENSION_ID_PATTERN.test(id)) throw new ExtensionInputError(`Not a Chrome extension id: ${id}`);
    return stage("store", async (handle, known) => {
      const bytes = await webStore.download(id, engineChromeVersion());
      const crx = await unpackCrx(handle, bytes, true);
      known.id = crx.id;
      if (crx.id !== id) throw new ExtensionRefusalError(refusals.idMismatch(id, crx.id));
      return crx.publicKey;
    });
  };

  return {
    async stageStore(ref) {
      const id = parseStoreRef(ref);
      if (!id) throw new ExtensionInputError(`Not a Chrome Web Store link or extension id: ${ref}`);
      return stageStoreId(id);
    },

    stageStoreId: async (id) => stageStoreId(id),

    stageCrx: (bytes) =>
      stage("crx", async (handle, known) => {
        const crx = await unpackCrx(handle, bytes, false);
        known.id = crx.id;
        return crx.publicKey;
      }),

    stageFolder: (path) =>
      stage("folder", async (handle) => {
        await copyExtensionFolder(path, handle.packageDir);
        return null;
      }),

    async readStaged(stageId) {
      const found = await staging.read(stageId);
      return (found?.meta.staged as StagedPackage | undefined) ?? null;
    },
  };
}
