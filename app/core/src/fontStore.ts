// The operator font store (hardware-leaks spec D5, engine/fonts/README.md):
// <dataRoot>/fonts/<os-key>/ holds the font files of one OS and a manifest.json
// that names the families of each file. tools/collect-os-fonts.sh fills it.

import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";

export interface FontManifestFile {
  file: string;
  families: string[];
}

// One face of a family that only an axis value or a weight tells apart from
// the family's other faces: the fonts.xml alias sans-serif-thin is Roboto at
// CSS weight 100 in the one variable Roboto file of Android 12 and later.
export interface FontStyle {
  family: string;
  weight?: number;
  width?: number;
}

// A face of the fonts.xml fallback list that draws emoji or symbols, and its
// fonts.xml lang: und-Zsye for an emoji face, und-Zsym for a symbol face.
export interface FallbackFace {
  file: string;
  family: string;
  lang: string;
}

export interface FontManifest {
  osKey: string;
  sourceHost: string;
  sourceOsVersion: string;
  collectedAt: string;
  license: string;
  files: FontManifestFile[];
  // A family with no file of its own and the family that stands in for it, as
  // fontconfig resolves it on that OS (Arial to Liberation Sans on Ubuntu). A
  // target can also be a key of styles.
  aliases: Record<string, string>;
  styles: Record<string, FontStyle>;
  // In fonts.xml order.
  emojiFallback: FallbackFace[];
}

export const MANIFEST_NAME = "manifest.json";

export function fontStoreDir(dataRoot: string): string {
  return join(dataRoot, "fonts");
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

function invalid(path: string, reason: string): Error {
  return new Error(`font store manifest ${path} is invalid: ${reason}; run tools/collect-os-fonts.sh again`);
}

function checkFile(path: string, entry: unknown): FontManifestFile {
  const value = entry as Partial<FontManifestFile>;
  if (typeof value?.file !== "string" || basename(value.file) !== value.file || value.file.startsWith(".")) {
    throw invalid(path, `file ${JSON.stringify(value?.file)} is not a plain file name in the OS folder`);
  }
  if (!Array.isArray(value.families) || !value.families.every((family) => typeof family === "string")) {
    throw invalid(path, `file ${value.file} has no families list`);
  }
  return { file: value.file, families: value.families };
}

function checkAliases(path: string, value: unknown): Record<string, string> {
  if (value === undefined) return {};
  const entries = typeof value === "object" && value !== null && !Array.isArray(value) ? Object.entries(value) : null;
  if (!entries || !entries.every(([, target]) => typeof target === "string")) {
    throw invalid(path, "aliases is not a map of family names");
  }
  return Object.fromEntries(entries) as Record<string, string>;
}

function isOptionalNumber(value: unknown): boolean {
  return value === undefined || (typeof value === "number" && Number.isFinite(value));
}

function checkStyles(path: string, value: unknown): Record<string, FontStyle> {
  if (value === undefined) return {};
  const entries = typeof value === "object" && value !== null && !Array.isArray(value) ? Object.entries(value) : null;
  if (!entries) throw invalid(path, "styles is not a map of style names");
  const styles: Record<string, FontStyle> = {};
  for (const [name, entry] of entries) {
    const style = entry as Partial<FontStyle>;
    if (typeof style?.family !== "string" || !isOptionalNumber(style.weight) || !isOptionalNumber(style.width)) {
      throw invalid(path, `style ${JSON.stringify(name)} needs a family and numeric weight and width`);
    }
    styles[name] = { family: style.family, weight: style.weight, width: style.width };
  }
  return styles;
}

function checkFallback(path: string, value: unknown): FallbackFace[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw invalid(path, "emojiFallback is not a list");
  return value.map((entry) => {
    const face = entry as Partial<FallbackFace>;
    if (typeof face?.family !== "string" || typeof face.lang !== "string") {
      throw invalid(path, `emojiFallback entry ${JSON.stringify(entry)} needs a family and a lang`);
    }
    return { file: checkFile(path, { file: face.file, families: [] }).file, family: face.family, lang: face.lang };
  });
}

function checkManifest(path: string, osKey: string, value: unknown): FontManifest {
  const manifest = value as Partial<FontManifest>;
  if (manifest?.osKey !== osKey) throw invalid(path, `osKey ${JSON.stringify(manifest?.osKey)} is not ${osKey}`);
  if (!Array.isArray(manifest.files)) throw invalid(path, "files is not a list");
  return {
    osKey,
    sourceHost: String(manifest.sourceHost ?? ""),
    sourceOsVersion: String(manifest.sourceOsVersion ?? ""),
    collectedAt: String(manifest.collectedAt ?? ""),
    license: String(manifest.license ?? ""),
    files: manifest.files.map((entry) => checkFile(path, entry)),
    aliases: checkAliases(path, manifest.aliases),
    styles: checkStyles(path, manifest.styles),
    emojiFallback: checkFallback(path, manifest.emojiFallback),
  };
}

// null when the store has no folder or no manifest for the OS key.
export async function readFontManifest(storeDir: string, osKey: string): Promise<FontManifest | null> {
  const path = join(storeDir, osKey, MANIFEST_NAME);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw invalid(path, (error as Error).message);
  }
  return checkManifest(path, osKey, parsed);
}

// The OS keys whose folder holds a manifest. A missing store holds none.
export async function fontStoreKeys(storeDir: string): Promise<string[]> {
  let entries: string[];
  try {
    entries = await readdir(storeDir);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  const keys: string[] = [];
  for (const entry of entries.sort()) {
    try {
      if ((await stat(join(storeDir, entry, MANIFEST_NAME))).isFile()) keys.push(entry);
    } catch (error) {
      if (!isMissing(error) && (error as NodeJS.ErrnoException).code !== "ENOTDIR") throw error;
    }
  }
  return keys;
}
