// Manifest facts, the Manifest V3 refusals and warnings, and what a site can see of an extension
// (profile-extensions spec 2.8, 2.9, 2.12).

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ExtensionRefusalError, refusals, type ExtensionRefusal } from "./extensionRefusal.ts";

export interface ManifestFacts {
  name: string;
  version: string;
  manifestVersion: number;
  minimumChromeVersion: string | null;
  permissions: string[];
  hostPermissions: string[];
  contentScriptMatches: string[];
  hasWebAccessibleResources: boolean;
  iconPath: string | null;
  key: string | null;
  hasApp: boolean;
  hasTheme: boolean;
}

export interface ExtensionWarning {
  code: "privacy" | "debugger" | "nativeMessaging";
  message: string;
}

export interface ExtensionRisk {
  code: "proxy_permission";
  message: string;
}

export interface ExtensionReach {
  allSites: boolean;
  contentScriptMatches: string[];
  hostPermissions: string[];
  webAccessibleResources: boolean;
}

export const ALL_SITE_MATCHES = ["<all_urls>", "*://*/*", "http://*/*", "https://*/*"];

const WARNINGS: ExtensionWarning[] = [
  { code: "privacy", message: "It can change the WebRTC IP policy of the profile." },
  { code: "debugger", message: "It can attach DevTools to tabs. Chrome then shows a debugging bar." },
  { code: "nativeMessaging", message: "Its desktop app link does not work in profiles." },
];

// A risk blocks the commit until a person accepts its code. An extension proxy outranks
// --proxy-server in the pref store order, so it replaces the profile proxy.
const RISKS: { permission: string; risk: ExtensionRisk }[] = [
  {
    permission: "proxy",
    risk: { code: "proxy_permission", message: "It can change the proxy, so the profile proxy would stop applying." },
  },
];

type Json = Record<string, unknown>;

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

async function readJson(path: string): Promise<Json | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

// Resolves "__MSG_name__" from _locales/<default_locale>/messages.json. Chrome matches the
// message name without case.
async function localizedName(dir: string, manifest: Json, name: string): Promise<string> {
  const match = /^__MSG_(.+)__$/.exec(name);
  const locale = stringOrNull(manifest.default_locale);
  if (!match?.[1] || !locale || /[/\\]|\.\./.test(locale)) return name;
  const messages = await readJson(join(dir, "_locales", locale, "messages.json"));
  const wanted = match[1].toLowerCase();
  const entry = Object.entries(messages ?? {}).find(([key]) => key.toLowerCase() === wanted)?.[1];
  const message = entry && typeof entry === "object" ? (entry as Json).message : undefined;
  return typeof message === "string" ? message : name;
}

function largestIcon(icons: unknown): string | null {
  if (typeof icons === "string") return icons;
  if (!icons || typeof icons !== "object") return null;
  const sized = Object.entries(icons as Json)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .sort((a, b) => Number(b[0]) - Number(a[0]));
  return sized[0]?.[1] ?? null;
}

// The parsed manifest.json of an unpacked extension, or a no_manifest refusal.
export async function readManifestObject(dir: string): Promise<Record<string, unknown>> {
  const manifest = await readJson(join(dir, "manifest.json"));
  if (!manifest) throw new ExtensionRefusalError(refusals.noManifest("The package has no readable manifest.json."));
  return manifest;
}

export async function readExtensionManifest(dir: string): Promise<ManifestFacts> {
  const manifest = await readManifestObject(dir);
  const action = (manifest.action ?? {}) as Json;
  const contentScripts = Array.isArray(manifest.content_scripts) ? (manifest.content_scripts as Json[]) : [];
  return {
    name: await localizedName(dir, manifest, typeof manifest.name === "string" ? manifest.name : ""),
    version: typeof manifest.version === "string" ? manifest.version : "",
    manifestVersion: typeof manifest.manifest_version === "number" ? manifest.manifest_version : 1,
    minimumChromeVersion: stringOrNull(manifest.minimum_chrome_version),
    permissions: strings(manifest.permissions),
    hostPermissions: strings(manifest.host_permissions),
    contentScriptMatches: [...new Set(contentScripts.flatMap((script) => strings(script?.matches)))],
    hasWebAccessibleResources: Array.isArray(manifest.web_accessible_resources) && manifest.web_accessible_resources.length > 0,
    iconPath: largestIcon(manifest.icons) ?? largestIcon(action.default_icon),
    key: stringOrNull(manifest.key),
    hasApp: "app" in manifest,
    hasTheme: "theme" in manifest,
  };
}

export function compareChromeVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

// The rule of Chrome's manifest "version": one to four parts, each 0 to 65535 without a leading
// zero. The library also uses the version as a folder name (D3).
export function isChromeVersion(version: string): boolean {
  const parts = version.split(".");
  return parts.length <= 4 && parts.every((part) => /^(0|[1-9][0-9]{0,4})$/.test(part) && Number(part) <= 65535);
}

function manifestRefusal(facts: ManifestFacts, engineChromeVersion: string): ExtensionRefusal | null {
  if (!isChromeVersion(facts.version)) return refusals.invalidVersion(facts.version);
  if (facts.hasApp || facts.hasTheme) return refusals.appOrTheme();
  if (facts.manifestVersion !== 3) return refusals.manifestV2(engineChromeVersion);
  const minimum = facts.minimumChromeVersion;
  if (minimum && compareChromeVersions(minimum, engineChromeVersion) > 0) {
    return refusals.minimumChrome(minimum, engineChromeVersion);
  }
  return null;
}

export function checkManifest(
  facts: ManifestFacts,
  engineChromeVersion: string,
): { refusal: ExtensionRefusal | null; warnings: ExtensionWarning[]; risks: ExtensionRisk[] } {
  return {
    refusal: manifestRefusal(facts, engineChromeVersion),
    warnings: WARNINGS.filter((warning) => facts.permissions.includes(warning.code)),
    risks: RISKS.filter((entry) => facts.permissions.includes(entry.permission)).map((entry) => entry.risk),
  };
}

// The permissions, host permissions and content-script matches that `next` adds (spec 2.9, R9).
export function addedPermissions(previous: ManifestFacts, next: ManifestFacts): string[] {
  const added = (before: string[], after: string[]) => after.filter((item) => !before.includes(item));
  return [
    ...new Set([
      ...added(previous.permissions, next.permissions),
      ...added(previous.hostPermissions, next.hostPermissions),
      ...added(previous.contentScriptMatches, next.contentScriptMatches),
    ]),
  ];
}

export function extensionReach(facts: ManifestFacts): ExtensionReach {
  return {
    allSites: facts.contentScriptMatches.some((match) => ALL_SITE_MATCHES.includes(match)),
    contentScriptMatches: facts.contentScriptMatches,
    hostPermissions: facts.hostPermissions,
    webAccessibleResources: facts.hasWebAccessibleResources,
  };
}

// The sites-visible rule of spec 2.12: an all-sites content script, or with Hide extensions
// off, also web-accessible resources.
export function siteVisible(
  entry: { contentScriptMatches: string[]; hasWebAccessibleResources: boolean },
  hideExtensions: boolean,
): boolean {
  if (entry.contentScriptMatches.some((match) => ALL_SITE_MATCHES.includes(match))) return true;
  return !hideExtensions && entry.hasWebAccessibleResources;
}
