// One extension library service on a temp database and data dir, shared by the
// library, API and purge tests. The Web Store is `noStore` unless a test passes
// a client.

import { join } from "node:path";
import type { ExtensionPolicy } from "@antidetect/contracts";
import type { Db, SqliteProfileStore } from "@antidetect/profiles";
import type { DeviceDb } from "../../src/deviceDb.ts";
import { createExtensionLibrary, type ExtensionLibraryService, type RunningSession } from "../../src/extensionLibrary.ts";
import { createExtensionStager } from "../../src/extensionStager.ts";
import { createStagingArea } from "../../src/extensionStaging.ts";
import { ExtensionStore } from "../../src/extensionStore.ts";
import { ProfileOptionsStore } from "../../src/profileOptionsStore.ts";
import type { WebStoreClient } from "../../src/webStoreClient.ts";

export const TEST_ENGINE_VERSION = "141.0.7390.54";

export const noStore: WebStoreClient = {
  download: async (id) => {
    throw new Error(`no store download in this test (${id})`);
  },
  latestVersion: async () => null,
};

export interface TestLibraryOptions {
  db: Db;
  dir: string;
  profiles: SqliteProfileStore;
  deviceDb: Pick<DeviceDb, "getConfig">;
  runningSessions: () => RunningSession[];
  webStore?: WebStoreClient;
  publisherKeyHash?: Buffer;
  store?: ExtensionStore;
  options?: ProfileOptionsStore;
  // The sink of the live load failure lines.
  log?: (line: string) => void;
  // The shipped managed settings. Absent, extensionSettingsDefaults.json.
  settingsDefaults?: ExtensionPolicy;
}

export function createTestLibrary(input: TestLibraryOptions): ExtensionLibraryService {
  const libraryDir = join(input.dir, "extensions");
  const staging = createStagingArea({ root: join(libraryDir, ".staging") });
  const webStore = input.webStore ?? noStore;
  const options = input.options ?? new ProfileOptionsStore(input.db);
  return createExtensionLibrary({
    store: input.store ?? new ExtensionStore(input.db),
    profiles: input.profiles,
    deviceDb: input.deviceDb,
    optionsFor: (profileId) => options.get(profileId),
    staging,
    stager: createExtensionStager({
      staging,
      webStore,
      engineChromeVersion: () => TEST_ENGINE_VERSION,
      ...(input.publisherKeyHash ? { publisherKeyHash: input.publisherKeyHash } : {}),
    }),
    webStore,
    libraryDir,
    engineChromeVersion: () => TEST_ENGINE_VERSION,
    runningSessions: input.runningSessions,
    ...(input.log ? { log: input.log } : {}),
    ...(input.settingsDefaults ? { settingsDefaults: input.settingsDefaults } : {}),
  });
}
