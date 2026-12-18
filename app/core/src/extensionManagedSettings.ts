// The managed settings of the library entries (extension-settings spec 2.4 to
// 2.8). The schema comes from the extension's own storage.managed_schema file,
// the defaults from extensionSettingsDefaults.json, the user's values from the
// managed_settings column. Nothing is held in process memory.

import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type { ExtensionManagedSettings, ExtensionPolicy } from "@antidetect/contracts";
import { unprocessable } from "./errors.ts";
import type { ExtensionRow, ExtensionStore } from "./extensionStore.ts";
import { effectiveSettings, settingsProblems, type ManagedValues } from "./managedSettings.ts";

export interface ManagedSettingsDeps {
  store: ExtensionStore;
  defaults: ExtensionPolicy;
  versionDir: (id: string, version: string) => string;
  log: (line: string) => void;
}

export interface ManagedSettingsService {
  read(row: ExtensionRow): Promise<ExtensionManagedSettings>;
  // null clears the user's values ("Reset to defaults").
  write(row: ExtensionRow, settings: ManagedValues | null): Promise<ExtensionManagedSettings>;
  // The effective settings of each live id that has any. An id whose schema
  // does not read is logged and left out, so a launch still starts.
  policyFor(ids: readonly string[]): Promise<ExtensionPolicy>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJsonObject(path: string, what: string): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
  if (!isObject(parsed)) throw new Error(`${what} ${path} is not a JSON object`);
  return parsed;
}

// The managed schema of an unpacked version folder, or null when the manifest
// names none. A schema path outside the folder is refused.
export async function readManagedSchema(folder: string): Promise<Record<string, unknown> | null> {
  const manifest = await readJsonObject(resolve(folder, "manifest.json"), "manifest");
  const name = isObject(manifest.storage) ? manifest.storage.managed_schema : undefined;
  if (name === undefined) return null;
  if (typeof name !== "string" || name === "") throw new Error(`storage.managed_schema of ${folder} is not a file name`);
  const path = resolve(folder, name);
  const inside = relative(resolve(folder), path);
  if (inside.startsWith("..") || isAbsolute(inside)) {
    throw new Error(`storage.managed_schema ${JSON.stringify(name)} of ${folder} names a file outside the extension`);
  }
  return readJsonObject(path, "managed schema");
}

export function createManagedSettings(deps: ManagedSettingsDeps): ManagedSettingsService {
  const schemaOf = (row: ExtensionRow): Promise<Record<string, unknown> | null> =>
    readManagedSchema(deps.versionDir(row.id, row.version));

  // An extension with no managed schema gets no managed storage, so its defaults entry is ignored.
  function answer(row: ExtensionRow, schema: Record<string, unknown> | null): ExtensionManagedSettings {
    const defaults = deps.defaults[row.id] ?? {};
    const user = deps.store.managedSettings(row.id);
    return {
      extensionId: row.id,
      schema,
      defaults,
      user,
      effective: schema === null ? {} : effectiveSettings(defaults, user),
    };
  }

  return {
    async read(row) {
      return answer(row, await schemaOf(row));
    },
    async write(row, settings) {
      const schema = await schemaOf(row);
      if (schema === null) {
        throw unprocessable(`extension ${row.name} (${row.id}) declares no storage.managed_schema, so it takes no managed settings`, {
          code: "no_managed_schema",
        });
      }
      if (settings !== null) {
        const problems = settingsProblems(schema, settings);
        if (problems.length > 0) throw unprocessable(problems.join("; "), { code: "invalid_managed_settings" });
      }
      deps.store.setManagedSettings(row.id, settings);
      return answer(row, schema);
    },
    async policyFor(ids) {
      const policy: ExtensionPolicy = {};
      for (const id of ids) {
        const row = deps.store.get(id);
        if (!row || row.removedAt !== null) continue;
        let schema: Record<string, unknown> | null;
        try {
          schema = await schemaOf(row);
        } catch (error) {
          deps.log(`extension ${id}: its managed schema does not read, so it gets no settings: ${error instanceof Error ? error.message : String(error)}`);
          continue;
        }
        const { effective } = answer(row, schema);
        if (Object.keys(effective).length > 0) policy[id] = effective;
      }
      return policy;
    },
  };
}
