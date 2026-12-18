// The Fonts machine check (hardware-leaks spec 2.9, D5): the operator font
// store must hold a folder for every OS key of the complete devices, and a file
// that the engine can draw, or an alias, for every family a device lists. A
// launch without the folder draws with the host fonts (fontSet.ts launchFontSet).

import type { DeviceConfig, MachineCheck, MachineShortfall } from "@antidetect/contracts";
import { join } from "node:path";
import { fontFileState, type FontFileState } from "./fontOutlines.ts";
import { readFontManifest, type FontManifest } from "./fontStore.ts";
import { fontStoreKeyFor } from "./osKey.ts";

const HOST_FONTS = "Profiles of this OS draw text with the fonts of this machine.";

function listedFamilies(config: DeviceConfig): string[] {
  return config.emojiFamily ? [...config.fonts, config.emojiFamily] : [...config.fonts];
}

function configsByKey(configs: readonly DeviceConfig[]): Map<string, DeviceConfig[]> {
  const byKey = new Map<string, DeviceConfig[]>();
  for (const config of configs) {
    const key = fontStoreKeyFor(config);
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), config]);
  }
  return new Map([...byKey.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

// A family maps to the files that name it. A file stands for its families only
// when the engine can draw it.
interface FamilyFiles {
  drawable: Set<string>;
  undrawable: Map<string, { file: string; state: FontFileState }>;
}

async function familyFiles(storeDir: string, manifest: FontManifest, wanted: ReadonlySet<string>): Promise<FamilyFiles> {
  const drawable = new Set(Object.keys(manifest.aliases).map((family) => family.toLowerCase()));
  const undrawable = new Map<string, { file: string; state: FontFileState }>();
  for (const entry of manifest.files) {
    const families = entry.families.map((family) => family.toLowerCase()).filter((family) => wanted.has(family));
    if (families.length === 0) continue;
    const state = await fontFileState(join(storeDir, manifest.osKey, entry.file));
    for (const family of families) {
      if (state === "drawable") drawable.add(family);
      else undrawable.set(family, { file: entry.file, state });
    }
  }
  return { drawable, undrawable };
}

function devicesListing(configs: readonly DeviceConfig[], families: ReadonlySet<string>): number {
  return configs.filter((config) => listedFamilies(config).some((family) => families.has(family))).length;
}

const ABSENT = "Pages that test these families find them missing. The real device has them.";

async function familyShortfalls(
  storeDir: string,
  key: string,
  configs: readonly DeviceConfig[],
  manifest: FontManifest,
): Promise<MachineShortfall[]> {
  const wanted = new Set(configs.flatMap((config) => listedFamilies(config).map((family) => family.toLowerCase())));
  const files = await familyFiles(storeDir, manifest, wanted);
  const noFile = new Set<string>();
  const byFile = new Map<string, { state: FontFileState; families: Set<string> }>();
  for (const family of configs.flatMap(listedFamilies)) {
    const lower = family.toLowerCase();
    if (files.drawable.has(lower)) continue;
    const found = files.undrawable.get(lower);
    if (!found) noFile.add(family);
    else {
      const group = byFile.get(found.file) ?? { state: found.state, families: new Set<string>() };
      byFile.set(found.file, { ...group, families: group.families.add(family) });
    }
  }
  const shortfalls: MachineShortfall[] = [];
  if (noFile.size > 0) {
    shortfalls.push({ what: `${key}: no file for ${[...noFile].sort().join(", ")}`, devices: devicesListing(configs, noFile), instead: ABSENT });
  }
  for (const [file, group] of byFile) {
    const reason = group.state === "missing" ? "is missing from the store" : "has no outlines the engine can draw";
    shortfalls.push({
      what: `${key}: ${[...group.families].sort().join(", ")}: ${file} ${reason}`,
      devices: devicesListing(configs, group.families),
      instead: ABSENT,
    });
  }
  return shortfalls;
}

async function keyShortfalls(storeDir: string, key: string, configs: readonly DeviceConfig[]): Promise<MachineShortfall[]> {
  let manifest: FontManifest | null;
  try {
    manifest = await readFontManifest(storeDir, key);
  } catch (error) {
    return [{ what: `${key}: ${(error as Error).message}`, devices: configs.length, instead: HOST_FONTS }];
  }
  if (!manifest) {
    return [{ what: `${key}: the font store has no folder for this OS`, devices: configs.length, instead: HOST_FONTS }];
  }
  return familyShortfalls(storeDir, key, configs, manifest);
}

export async function fontsCheck(storeDir: string, configs: readonly DeviceConfig[]): Promise<MachineCheck> {
  const shortfalls: MachineShortfall[] = [];
  for (const [key, group] of configsByKey(configs)) {
    shortfalls.push(...(await keyShortfalls(storeDir, key, group)));
  }
  const pass = shortfalls.length === 0;
  return {
    id: "fonts",
    title: "Fonts",
    pass,
    explanation: pass
      ? "The font store holds every OS of the complete devices and a file for every font family they list."
      : "The font store lacks fonts that devices list. tools/collect-os-fonts.sh fills it from a machine of that OS.",
    shortfalls,
  };
}
