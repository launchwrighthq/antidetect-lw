// The shipped defaults file of extension-settings spec 2.4 (R4): each id is an
// extension id and each value a JSON object, and Authenticator turns its
// install help page off.

import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { EXTENSION_ID_PATTERN } from "../src/extensionId.ts";
import { loadExtensionSettingsDefaults, SETTINGS_DEFAULTS_FILE } from "../src/extensionSettingsDefaults.ts";

const AUTHENTICATOR = "bhghoamapcdpbohphigoooaddinpkbai";

describe("extensionSettingsDefaults.json (R4)", () => {
  it("keys each entry by a valid extension id with a JSON object value", () => {
    const parsed = JSON.parse(readFileSync(SETTINGS_DEFAULTS_FILE, "utf8")) as Record<string, unknown>;
    expect(Object.keys(parsed).length).toBeGreaterThan(0);
    for (const [id, values] of Object.entries(parsed)) {
      expect(id).toMatch(EXTENSION_ID_PATTERN);
      expect(typeof values === "object" && values !== null && !Array.isArray(values)).toBe(true);
    }
  });

  it("ships Authenticator with disableInstallHelp true", () => {
    expect(loadExtensionSettingsDefaults()).toEqual({ [AUTHENTICATOR]: { disableInstallHelp: true } });
  });

  it("refuses a bad id and a value that is not an object", async () => {
    const dir = await mkdtemp(join(tmpdir(), "settings-defaults-"));
    try {
      const file = join(dir, "defaults.json");
      await writeFile(file, JSON.stringify({ "not-an-id": {} }));
      expect(() => loadExtensionSettingsDefaults(pathToFileURL(file))).toThrow(/"not-an-id" is not a 32-letter id/);
      await writeFile(file, JSON.stringify({ [AUTHENTICATOR]: true }));
      expect(() => loadExtensionSettingsDefaults(pathToFileURL(file))).toThrow(/is not a JSON object/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
