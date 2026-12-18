#!/usr/bin/env node
// The check of the popular list (spec docs/specs/2026-12-09-extensions-marketplace.md 2.3, L1).
// It stages each entry of app/core/src/storeCatalog/popularExtensions.json through the core's
// own stager against the real Chrome Web Store, in a temporary data dir that it removes. It
// prints one line per entry: id, version, and "ok" or the refusal. An entry with a refusal or a
// failed download must leave the file. The exit code is 1 when any entry is not ok.
//
// Usage: node tools/check-popular-extensions.mjs <engine Chrome version, such as 141.0.7390.54>
// It needs the network, so it is not in the gate.

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createExtensionStager } from "../app/core/src/extensionStager.ts";
import { createStagingArea } from "../app/core/src/extensionStaging.ts";
import { createWebStoreClient } from "../app/core/src/webStoreClient.ts";

const POPULAR_FILE = new URL("../app/core/src/storeCatalog/popularExtensions.json", import.meta.url);
const CHROME_VERSION = /^\d+\.\d+\.\d+\.\d+$/;

async function checkEntry(stager, staging, entry) {
  try {
    const staged = await stager.stageStoreId(entry.id);
    await staging.remove(staged.stageId);
    const version = staged.facts?.version ?? "no version";
    return { ok: staged.refusal === null, text: `${version}  ${staged.refusal ? `refused: ${staged.refusal.code}, ${staged.refusal.message}` : "ok"}` };
  } catch (error) {
    const cause = error.cause instanceof Error ? ` (${error.cause.message})` : "";
    return { ok: false, text: `no version  failed: ${error.message}${cause}` };
  }
}

async function main() {
  const chromeVersion = process.argv[2] ?? "";
  if (!CHROME_VERSION.test(chromeVersion)) {
    throw new Error(`"${chromeVersion}" is not a Chrome version; pass four numbers, such as 141.0.7390.54`);
  }
  const entries = JSON.parse(await readFile(POPULAR_FILE, "utf8"));
  const dataDir = await mkdtemp(join(tmpdir(), "popular-extensions-"));
  const staging = createStagingArea({ root: join(dataDir, "extensions", ".staging") });
  const stager = createExtensionStager({ staging, webStore: createWebStoreClient(), engineChromeVersion: () => chromeVersion });
  let failures = 0;
  try {
    for (const entry of entries) {
      const result = await checkEntry(stager, staging, entry);
      if (!result.ok) failures += 1;
      console.log(`${entry.id}  ${entry.name}  ${result.text}`);
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
  console.log(`${entries.length - failures} of ${entries.length} entries are ok for Chrome ${chromeVersion}`);
  if (failures > 0) process.exitCode = 1;
}

await main();
