// The shipped managed settings of extension-settings spec 2.4, read from
// extensionSettingsDefaults.json. A bad entry stops the core with its id.

import { readFileSync } from "node:fs";
import type { ExtensionPolicy } from "@antidetect/contracts";
import { EXTENSION_ID_PATTERN } from "./extensionId.ts";

export const SETTINGS_DEFAULTS_FILE = new URL("./extensionSettingsDefaults.json", import.meta.url);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function loadExtensionSettingsDefaults(file: URL = SETTINGS_DEFAULTS_FILE): ExtensionPolicy {
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isObject(parsed)) throw new Error(`${file.pathname} is not a JSON object keyed by extension id`);
  for (const [id, values] of Object.entries(parsed)) {
    if (!EXTENSION_ID_PATTERN.test(id)) throw new Error(`${file.pathname}: ${JSON.stringify(id)} is not a 32-letter id of a to p`);
    if (!isObject(values)) throw new Error(`${file.pathname}: the value of ${id} is not a JSON object`);
  }
  return parsed as ExtensionPolicy;
}
