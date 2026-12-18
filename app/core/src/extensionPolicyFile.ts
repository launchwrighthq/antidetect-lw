// The managed settings file of one launch (extension-settings spec 2.7). It sits
// in the profile folder beside the font set file. The engine reads it from
// --antidetect-extension-policy before the first extension loads.

import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ExtensionPolicy } from "@antidetect/contracts";

export const EXTENSION_POLICY_FILE = "extension-policy.json";

// The absolute file path, or null with no settings. Then the file of an earlier
// launch goes, so no stale value stays in the profile folder.
export async function writeExtensionPolicyFile(userDataDir: string, policy: ExtensionPolicy): Promise<string | null> {
  const path = resolve(join(userDataDir, EXTENSION_POLICY_FILE));
  if (Object.keys(policy).length === 0) {
    await rm(path, { force: true });
    return null;
  }
  await mkdir(userDataDir, { recursive: true });
  await writeFile(path, JSON.stringify(policy), { mode: 0o600 });
  return path;
}
