// The parts of manifest.json that the fake engine models for extension
// automation (extension-automation spec 2.3 to 2.8). The fake runs no
// extension: each surface and API comes from these fields.

import type { ExtensionActionInfo, ExtensionCommandInfo } from "@antidetect/contracts";

export interface ExtensionManifest {
  name: string;
  version: string;
  manifestVersion: number;
  action: (ExtensionActionInfo & { popupPath: string | null }) | null;
  sidePanelPath: string | null;
  worker: boolean;
  optionsPath: string | null;
  commands: ExtensionCommandInfo[];
  permissions: string[];
  // host_permissions, permissions that are match patterns, and content script
  // matches: what the site access of the puzzle menu covers.
  hostPermissions: string[];
}

type Json = Record<string, unknown>;

function objectAt(manifest: Json, key: string): Json | undefined {
  const value = manifest[key];
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
}

function textAt(source: Json | undefined, key: string): string | null {
  const value = source?.[key];
  return typeof value === "string" && value !== "" ? value : null;
}

function texts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function isMatchPattern(permission: string): boolean {
  return permission === "<all_urls>" || permission.includes("://");
}

// action in Manifest V3, browser_action or page_action in Manifest V2.
function readAction(manifest: Json, name: string): ExtensionManifest["action"] {
  const action = objectAt(manifest, "action") ?? objectAt(manifest, "browser_action") ?? objectAt(manifest, "page_action");
  if (action === undefined) return null;
  const popupPath = textAt(action, "default_popup");
  return { title: textAt(action, "default_title") ?? name, popup: popupPath !== null, popupPath };
}

function readCommands(manifest: Json): ExtensionCommandInfo[] {
  const commands = objectAt(manifest, "commands") ?? {};
  return Object.entries(commands).map(([name, value]) => {
    const command = typeof value === "object" && value !== null ? (value as Json) : {};
    const suggested = objectAt(command, "suggested_key");
    return { name, description: textAt(command, "description") ?? "", shortcut: textAt(suggested, "default") ?? "" };
  });
}

function contentScriptMatches(manifest: Json): string[] {
  const scripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  return scripts.flatMap((script: unknown) => (typeof script === "object" && script !== null ? texts((script as Json).matches) : []));
}

export function parseExtensionManifest(manifest: Json): ExtensionManifest {
  const name = textAt(manifest, "name") ?? "";
  const declared = texts(manifest.permissions);
  const hosts = [...texts(manifest.host_permissions), ...declared.filter(isMatchPattern), ...contentScriptMatches(manifest)];
  return {
    name,
    version: textAt(manifest, "version") ?? "",
    manifestVersion: typeof manifest.manifest_version === "number" ? manifest.manifest_version : 2,
    action: readAction(manifest, name),
    sidePanelPath: textAt(objectAt(manifest, "side_panel"), "default_path"),
    worker: textAt(objectAt(manifest, "background"), "service_worker") !== null,
    optionsPath: textAt(objectAt(manifest, "options_ui"), "page") ?? textAt(manifest, "options_page"),
    commands: readCommands(manifest),
    permissions: declared.filter((permission) => !isMatchPattern(permission)),
    hostPermissions: [...new Set(hosts)],
  };
}
