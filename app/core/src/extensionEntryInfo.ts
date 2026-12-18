// The list_extensions facts of an extension that no running engine holds, read
// from manifest.json of its library version folder (extension-automation spec
// 2.8). The engine reads the same fields from the loaded extension.

import type { EngineExtensionInfo, ExtensionCommandInfo } from "@antidetect/contracts";
import { readExtensionManifest, readManifestObject } from "./extensionManifest.ts";

type Json = Record<string, unknown>;

function objectAt(source: Json | undefined, key: string): Json | undefined {
  const value = source?.[key];
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
}

function textAt(source: Json | undefined, key: string): string | null {
  const value = source?.[key];
  return typeof value === "string" && value !== "" ? value : null;
}

function commandsOf(manifest: Json): ExtensionCommandInfo[] {
  return Object.entries(objectAt(manifest, "commands") ?? {}).map(([name, value]) => {
    const command = typeof value === "object" && value !== null ? (value as Json) : undefined;
    const shortcut = textAt(objectAt(command, "suggested_key"), "default") ?? "";
    return { name, description: textAt(command, "description") ?? "", shortcut };
  });
}

// siteAccess is null: the puzzle menu setting lives in the engine, which does
// not hold the extension.
export async function manifestExtensionInfo(id: string, versionDir: string): Promise<EngineExtensionInfo> {
  const manifest = await readManifestObject(versionDir);
  const facts = await readExtensionManifest(versionDir);
  const action = objectAt(manifest, "action") ?? objectAt(manifest, "browser_action");
  return {
    id,
    name: facts.name,
    version: facts.version,
    manifestVersion: facts.manifestVersion,
    action: action ? { title: textAt(action, "default_title") ?? facts.name, popup: textAt(action, "default_popup") !== null } : null,
    sidePanel: textAt(objectAt(manifest, "side_panel"), "default_path") !== null,
    worker: textAt(objectAt(manifest, "background"), "service_worker") !== null,
    optionsPage: textAt(objectAt(manifest, "options_ui"), "page") !== null || textAt(manifest, "options_page") !== null,
    commands: commandsOf(manifest),
    siteAccess: null,
  };
}
