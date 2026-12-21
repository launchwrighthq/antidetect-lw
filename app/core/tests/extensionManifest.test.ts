// Manifest facts, refusals, warnings and reach (profile-extensions spec 2.8, 2.9, 2.12, D7, R8).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addedPermissions,
  checkManifest,
  compareChromeVersions,
  extensionReach,
  readExtensionManifest,
  siteVisible,
  type ManifestFacts,
} from "../src/extensionManifest.ts";
import { ExtensionRefusalError } from "../src/extensionRefusal.ts";

const ENGINE = "141.0.7390.54";

function facts(overrides: Partial<ManifestFacts> = {}): ManifestFacts {
  return {
    name: "Test",
    version: "1.0.0",
    manifestVersion: 3,
    minimumChromeVersion: null,
    permissions: [],
    hostPermissions: [],
    contentScriptMatches: [],
    hasWebAccessibleResources: false,
    iconPath: null,
    key: null,
    hasApp: false,
    hasTheme: false,
    ...overrides,
  };
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-manifest-test-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("readExtensionManifest", () => {
  it("reads the facts and resolves a localized name", async () => {
    await writeFile(
      join(dir, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "__MSG_appName__",
        default_locale: "en",
        version: "12.4.1",
        minimum_chrome_version: "120",
        permissions: ["storage", "privacy"],
        host_permissions: ["https://example.com/*"],
        content_scripts: [{ matches: ["<all_urls>"] }, { matches: ["https://a.test/*", "<all_urls>"] }],
        web_accessible_resources: [{ resources: ["inpage.js"], matches: ["<all_urls>"] }],
        icons: { "16": "i16.png", "128": "i128.png", "48": "i48.png" },
        key: "AAAA",
      }),
    );
    await mkdir(join(dir, "_locales", "en"), { recursive: true });
    await writeFile(join(dir, "_locales", "en", "messages.json"), JSON.stringify({ APPNAME: { message: "MetaMask" } }));
    expect(await readExtensionManifest(dir)).toEqual({
      name: "MetaMask",
      version: "12.4.1",
      manifestVersion: 3,
      minimumChromeVersion: "120",
      permissions: ["storage", "privacy"],
      hostPermissions: ["https://example.com/*"],
      contentScriptMatches: ["<all_urls>", "https://a.test/*"],
      hasWebAccessibleResources: true,
      iconPath: "i128.png",
      key: "AAAA",
      hasApp: false,
      hasTheme: false,
    });
  });

  it("refuses a folder with no manifest", async () => {
    await expect(readExtensionManifest(dir)).rejects.toBeInstanceOf(ExtensionRefusalError);
  });
});

describe("checkManifest refusals (D7)", () => {
  const cases: [string, Partial<ManifestFacts>, string, string][] = [
    [
      "Manifest V2",
      { manifestVersion: 2 },
      "manifest_v2",
      "This extension uses Manifest V2. Chrome 141 runs Manifest V3 extensions only.",
    ],
    [
      "a minimum Chrome above the engine",
      { minimumChromeVersion: "142.0.1" },
      "minimum_chrome",
      "It needs Chrome 142.0.1 or later. This engine is Chrome 141.0.7390.54.",
    ],
    ["an app key", { hasApp: true }, "app_or_theme", "Apps and themes are not supported."],
    ["a theme key", { hasTheme: true }, "app_or_theme", "Apps and themes are not supported."],
  ];
  for (const [label, override, code, message] of cases) {
    it(`refuses ${label} with its text`, () => {
      expect(checkManifest(facts(override), ENGINE).refusal).toEqual({ code, message });
    });
  }

  it("accepts a minimum Chrome equal to the engine", () => {
    expect(checkManifest(facts({ minimumChromeVersion: ENGINE }), ENGINE).refusal).toBeNull();
  });

  it("lists the proxy permission as a risk to accept, not a refusal", () => {
    const result = checkManifest(facts({ permissions: ["storage", "proxy"] }), ENGINE);
    expect(result.refusal).toBeNull();
    expect(result.risks).toEqual([{ code: "proxy_permission", message: "It can change the proxy, so the profile proxy would stop applying." }]);
    expect(checkManifest(facts({ permissions: ["storage"] }), ENGINE).risks).toEqual([]);
  });
});

describe("checkManifest warnings (R8)", () => {
  it("warns for privacy, debugger and nativeMessaging and does not refuse", () => {
    const result = checkManifest(facts({ permissions: ["nativeMessaging", "debugger", "privacy", "tabs"] }), ENGINE);
    expect(result.refusal).toBeNull();
    expect(result.warnings).toEqual([
      { code: "privacy", message: "It can change the WebRTC IP policy of the profile." },
      { code: "debugger", message: "It can attach DevTools to tabs. Chrome then shows a debugging bar." },
      { code: "nativeMessaging", message: "Its desktop app link does not work in profiles." },
    ]);
  });

  it("gives no warning for plain permissions", () => {
    expect(checkManifest(facts({ permissions: ["storage"] }), ENGINE).warnings).toEqual([]);
  });
});

describe("compareChromeVersions", () => {
  it("compares dotted numbers part by part", () => {
    expect(compareChromeVersions("141.0.7390.54", "141.0.7390.54")).toBe(0);
    expect(compareChromeVersions("141", "141.0.7390.54")).toBe(-1);
    expect(compareChromeVersions("141.0.10000", "141.0.7390.54")).toBe(1);
    expect(compareChromeVersions("99", "141")).toBe(-1);
  });
});

describe("addedPermissions (R9)", () => {
  it("lists new permissions, host permissions and content-script matches", () => {
    const previous = facts({ permissions: ["storage"], hostPermissions: ["https://a.test/*"] });
    const next = facts({
      permissions: ["storage", "tabs"],
      hostPermissions: ["https://a.test/*", "https://b.test/*"],
      contentScriptMatches: ["<all_urls>"],
    });
    expect(addedPermissions(previous, next)).toEqual(["tabs", "https://b.test/*", "<all_urls>"]);
    expect(addedPermissions(next, previous)).toEqual([]);
  });
});

describe("reach and siteVisible (2.12)", () => {
  it("marks an all-sites content script", () => {
    expect(extensionReach(facts({ contentScriptMatches: ["https://*/*"], hasWebAccessibleResources: true }))).toEqual({
      allSites: true,
      contentScriptMatches: ["https://*/*"],
      hostPermissions: [],
      webAccessibleResources: true,
    });
    expect(extensionReach(facts({ contentScriptMatches: ["https://a.test/*"] })).allSites).toBe(false);
  });

  it("counts web-accessible resources only with hiding off", () => {
    const war = { contentScriptMatches: ["https://a.test/*"], hasWebAccessibleResources: true };
    expect(siteVisible(war, true)).toBe(false);
    expect(siteVisible(war, false)).toBe(true);
    expect(siteVisible({ contentScriptMatches: ["*://*/*"], hasWebAccessibleResources: false }, true)).toBe(true);
    expect(siteVisible({ contentScriptMatches: [], hasWebAccessibleResources: false }, false)).toBe(false);
  });
});
