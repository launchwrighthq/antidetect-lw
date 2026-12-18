// Reads the manifest icon of an unpacked extension folder (extensions-marketplace spec 2.5).
// `iconPath` is ManifestFacts.iconPath, the largest icon that extensionManifest.ts selected.

import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { notFound } from "../errors.ts";
import type { ExtensionIcon } from "../extensionLibrary.ts";

const ICON_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".bmp": "image/bmp",
};

// `owner` names the package in the 404 message, such as "stage <id>".
export async function readPackageIcon(packageDir: string, iconPath: string | null, owner: string): Promise<ExtensionIcon> {
  if (!iconPath) throw notFound(`${owner} has no icon`);
  const base = resolve(packageDir);
  const path = resolve(base, iconPath.replace(/^\/+/, ""));
  if (!path.startsWith(base + sep)) throw notFound(`the icon of ${owner} is outside its folder`);
  const contentType = ICON_TYPES[extname(path).toLowerCase()];
  if (!contentType) throw notFound(`the icon of ${owner} is not an image type`);
  try {
    return { bytes: await readFile(path), contentType };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw notFound(`the icon file of ${owner} is missing`);
    throw error;
  }
}
