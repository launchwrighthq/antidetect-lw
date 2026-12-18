// A core over real stores for the CSV import and "Create several" tests. It
// seeds complete catalog devices into the device database, so the random and
// filtered device rules have a pool, and gives the BatchDeps a planner takes.

import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { createInMemoryKeychain, type KeychainStore } from "@antidetect/proxy";
import type { BatchDeps, BatchPlan, CookieImportPort, ItemOutcome, OrganisationPort } from "../../src/batchPlan.ts";
import type { CatalogDevice } from "../../src/deviceCatalog.ts";
import { deviceCatalog } from "../../src/hardwarePresets.ts";
import { startAssignHarness, type AssignHarness } from "./assignHarness.ts";

const requireFromHere = createRequire(import.meta.url);

const DEVICE_CLASS: Record<string, string> = { Windows: "windows-desktop", macOS: "mac-laptop", Android: "android-phone" };

// The first `count` complete catalog devices of each platform.
export function catalogDevices(platform: string, count: number): CatalogDevice[] {
  return deviceCatalog.filter((device) => device.complete && !device.retired && device.platform === platform).slice(0, count);
}

function seedDevices(dbPath: string, devices: readonly CatalogDevice[]): void {
  const db = new Database(dbPath);
  db.exec(readFileSync(requireFromHere.resolve("@antidetect/contracts/db/device-schema.sql"), "utf8"));
  const insert = db.prepare(
    `INSERT OR REPLACE INTO device_profiles
     (id, device_class, os, chrome_version, valid_version_min, valid_version_max, source, collected_at, config_json, needs_version_bump)
     VALUES (?, ?, ?, ?, ?, ?, 'import', ?, ?, 0)`,
  );
  for (const device of devices) {
    const version = device.deviceConfig.chromeVersion;
    insert.run(device.id, DEVICE_CLASS[device.platform], device.platform, version, version, version, new Date().toISOString(), JSON.stringify(device.deviceConfig));
  }
  db.close();
}

export interface CreateHarness extends AssignHarness {
  dir: string;
  keychain: KeychainStore;
  deps(ports?: { organisation?: OrganisationPort; cookies?: CookieImportPort }): BatchDeps;
  dispose(): Promise<void>;
}

export async function startCreateHarness(devices: readonly CatalogDevice[] = catalogDevices("Windows", 8)): Promise<CreateHarness> {
  const dir = await mkdtemp(join(tmpdir(), "antidetect-create-"));
  seedDevices(join(dir, "devices.db"), devices);
  const keychain = createInMemoryKeychain();
  const harness = startAssignHarness(dir, keychain);
  return {
    ...harness,
    dir,
    keychain,
    deps: (ports = {}) => ({ api: harness.api, ctx: harness.ctx, availableMemoryBytes: async () => 8 * 1024 ** 3, ...ports }),
    async dispose() {
      await harness.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

// Runs the items that are not skipped, one at a time, as the runner does for a
// create batch. A failed item gives its error.
export async function runItems(plan: BatchPlan): Promise<Array<ItemOutcome | Error | "skipped">> {
  const outcomes: Array<ItemOutcome | Error | "skipped"> = [];
  for (const item of plan.items) {
    if (item.skip) outcomes.push("skipped");
    else outcomes.push(await item.run().catch((error: unknown) => (error instanceof Error ? error : new Error(String(error)))));
  }
  return outcomes;
}

// The stub tag and start-page service of profile-organisation.
export function stubOrganisation(): OrganisationPort & { assigned: Array<[string, string]>; pages: Map<string, string[]> } {
  const tags: Array<{ id: string; name: string }> = [];
  const assigned: Array<[string, string]> = [];
  const pages = new Map<string, string[]>();
  return {
    assigned,
    pages,
    listTags: async () => [...tags],
    createTag: async ({ name }) => {
      const tag = { id: `tag-${tags.length + 1}`, name };
      tags.push(tag);
      return tag;
    },
    assignTag: async (tagId, profileIds) => {
      for (const id of profileIds) assigned.push([tagId, id]);
      return profileIds.length;
    },
    writeStartPages: async (profileId, urls) => {
      pages.set(profileId, urls);
    },
  };
}
