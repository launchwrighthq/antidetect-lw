// The runtime state of one fake extension and the chrome object that its
// pages, worker and offscreen document see (extension-automation spec 2.5,
// 2.6). The fake models chrome.runtime, chrome.storage.local and
// chrome.permissions only.

import vm from "node:vm";
import type { EvaluateResult, ExtensionSiteAccess } from "@antidetect/contracts";
import type { HeldExtension } from "./loadedExtensions.ts";
import { scriptResult } from "./pageDom.ts";

export interface ExtensionState {
  // The origin of on_site access.
  site?: string;
  access: ExtensionSiteAccess;
  readonly storage: Map<string, unknown>;
  // What an accepted permission prompt granted.
  readonly grantedPermissions: Set<string>;
  readonly grantedOrigins: Set<string>;
  workerRunning: boolean;
  workerStarts: number;
}

// Chromium grants the host permissions of the manifest at install.
export function newExtensionState(): ExtensionState {
  return {
    access: "on_all_sites",
    storage: new Map(),
    grantedPermissions: new Set(),
    grantedOrigins: new Set(),
    workerRunning: false,
    workerStarts: 0,
  };
}

function grantedOrigins(extension: HeldExtension, state: ExtensionState): string[] {
  const byAccess =
    state.access === "on_all_sites" ? extension.manifest.hostPermissions : state.access === "on_site" && state.site !== undefined ? [`${state.site}/*`] : [];
  return [...new Set([...byAccess, ...state.grantedOrigins])];
}

function pick(storage: Map<string, unknown>, keys: unknown): Record<string, unknown> {
  const names = keys === undefined || keys === null ? [...storage.keys()] : typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys.map(String) : [];
  return Object.fromEntries(names.filter((name) => storage.has(name)).map((name) => [name, storage.get(name)]));
}

export function chromeApi(extension: HeldExtension, state: ExtensionState): Record<string, unknown> {
  const { manifest } = extension;
  const permissions = (): { permissions: string[]; origins: string[] } => ({
    permissions: [...new Set([...manifest.permissions, ...state.grantedPermissions])],
    origins: grantedOrigins(extension, state),
  });
  return {
    runtime: {
      id: extension.id,
      getManifest: () => ({ name: manifest.name, version: manifest.version, manifest_version: manifest.manifestVersion }),
    },
    storage: {
      local: {
        get: async (keys?: unknown) => pick(state.storage, keys),
        set: async (items: Record<string, unknown>) => {
          for (const [name, value] of Object.entries(items)) state.storage.set(name, structuredClone(value));
        },
      },
    },
    permissions: {
      getAll: async () => permissions(),
      contains: async (wanted: { permissions?: string[]; origins?: string[] }) => {
        const held = permissions();
        return (wanted.permissions ?? []).every((name) => held.permissions.includes(name)) && (wanted.origins ?? []).every((origin) => held.origins.includes(origin));
      },
    },
  };
}

// The script runs in a context of its own with the chrome object and self, as
// in a service worker global scope. This is the evaluate method itself.
export function runInWorker(extension: HeldExtension, state: ExtensionState, script: string): Promise<EvaluateResult> {
  const context = vm.createContext({ chrome: chromeApi(extension, state) });
  vm.runInContext("globalThis.self = globalThis;", context);
  return scriptResult("main", () => vm.runInContext(script, context));
}
