// The extensions that the fake engine holds (extensions-marketplace spec 2.7).
// It runs no extension. It reads the manifest of a folder and keeps the id and
// the fields of extensionManifest.ts, so a test can assert what a launch or a
// loadExtensions call loaded.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FailedExtensionLoad, LoadExtensionsResult, LoadedExtension } from "@antidetect/contracts";
import { parseExtensionManifest, type ExtensionManifest } from "./extensionManifest.ts";

// Test switches of main.ts. The engine host passes each of its engineArgs with
// the prefix on to the fake engine.
export const FAKE_ENGINE_SWITCH_PREFIX = "--fake-engine-";
export const NO_LOAD_EXTENSIONS_SWITCH = `${FAKE_ENGINE_SWITCH_PREFIX}no-load-extensions`;
export const FAIL_EXTENSION_LOAD_SWITCH = `${FAKE_ENGINE_SWITCH_PREFIX}fail-extension-load`;
export const FAIL_EXTENSION_UNLOAD_SWITCH = `${FAKE_ENGINE_SWITCH_PREFIX}fail-extension-unload`;
// Every extension automation method answers unknown_method, as an engine build
// before extension-automation spec.
export const NO_EXTENSION_AUTOMATION_SWITCH = `${FAKE_ENGINE_SWITCH_PREFIX}no-extension-automation`;

// The test-only request that reads the loaded set. It is not in ENGINE_METHODS.
export const FAKE_LOADED_EXTENSIONS_METHOD = "fakeLoadedExtensions";

// The first 32 hex digits of a SHA-256, with 0 to f mapped to a to p
// (components/crx_file/id_util.cc).
function idFromBytes(bytes: Buffer): string {
  const hex = createHash("sha256").update(bytes).digest("hex").slice(0, 32);
  return [...hex].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join("");
}

// The id of the manifest key, the DER public key in base64. An unpacked
// folder with no key takes the id of its path, as in Chromium.
export function readExtensionId(folder: string): string {
  return idOfManifest(folder, readManifest(folder));
}

function readManifest(folder: string): Record<string, unknown> {
  const manifest: unknown = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
  if (typeof manifest !== "object" || manifest === null || Array.isArray(manifest)) {
    throw new Error("manifest.json is not a JSON object");
  }
  return manifest as Record<string, unknown>;
}

function idOfManifest(folder: string, manifest: Record<string, unknown>): string {
  const key = manifest["key"];
  if (key === undefined) return idFromBytes(Buffer.from(folder, "utf8"));
  if (typeof key !== "string" || key.trim() === "") throw new Error("the manifest key is not a base64 text");
  return extensionIdOfKey(key);
}

export function extensionIdOfKey(key: string): string {
  return idFromBytes(Buffer.from(key.replace(/\s+/g, ""), "base64"));
}

export interface LoadedExtensionsOptions {
  // Every folder of a load call fails, for a test of the failure path.
  failLoads?: boolean;
  // Every id of an unload call fails, and the extension stays.
  failUnloads?: boolean;
}

// One extension that the engine holds, with the manifest fields that extension
// automation models.
export interface HeldExtension extends LoadedExtension {
  manifest: ExtensionManifest;
}

export class LoadedExtensions {
  private readonly byFolder = new Map<string, HeldExtension>();
  private readonly failLoads: boolean;
  readonly failUnloads: boolean;

  // A launch folder with no readable manifest stays out, as Chromium skips a
  // --load-extension folder that it cannot load.
  constructor(
    private readonly launchFolders: readonly string[],
    options: LoadedExtensionsOptions = {},
  ) {
    this.failLoads = options.failLoads ?? false;
    this.failUnloads = options.failUnloads ?? false;
    this.loadLaunchSet();
  }

  // An unload leaves no disable reason, so each launch loads the whole launch
  // set again (extension-automation spec 2.8).
  loadLaunchSet(): void {
    for (const folder of this.launchFolders) this.loadOne(folder, false);
  }

  load(folders: readonly string[]): LoadExtensionsResult {
    const loaded: LoadedExtension[] = [];
    const failed: FailedExtensionLoad[] = [];
    for (const folder of folders) {
      const outcome = this.loadOne(folder, this.failLoads);
      if ("id" in outcome) loaded.push(outcome);
      else failed.push(outcome);
    }
    return { loaded, failed };
  }

  list(): LoadedExtension[] {
    return [...this.byFolder.values()].map(({ id, folder }) => ({ id, folder }));
  }

  // One entry per id. Two folders with one id keep the first.
  held(): HeldExtension[] {
    const byId = new Map<string, HeldExtension>();
    for (const extension of this.byFolder.values()) if (!byId.has(extension.id)) byId.set(extension.id, extension);
    return [...byId.values()];
  }

  find(id: string): HeldExtension | undefined {
    return this.held().find((extension) => extension.id === id);
  }

  // Removes every folder of the id. False when the engine holds no such id.
  unload(id: string): boolean {
    const folders = [...this.byFolder.values()].filter((extension) => extension.id === id).map((extension) => extension.folder);
    for (const folder of folders) this.byFolder.delete(folder);
    return folders.length > 0;
  }

  private loadOne(folder: string, refuse: boolean): LoadedExtension | FailedExtensionLoad {
    const held = this.byFolder.get(folder);
    if (held) return { id: held.id, folder };
    if (refuse) return { folder, message: `the fake engine refuses ${folder}` };
    let extension: HeldExtension;
    try {
      const manifest = readManifest(folder);
      extension = { id: idOfManifest(folder, manifest), folder, manifest: parseExtensionManifest(manifest) };
    } catch (error) {
      return { folder, message: `cannot load ${folder}: ${error instanceof Error ? error.message : String(error)}` };
    }
    this.byFolder.set(folder, extension);
    return { id: extension.id, folder };
  }
}
