// The popular list of extensions-marketplace spec 2.3, read from popularExtensions.json. The
// loader checks the file at start, so a bad entry stops the core with its index.

import { readFileSync } from "node:fs";
import { EXTENSION_ID_PATTERN } from "../extensionId.ts";
import { STORE_CATEGORIES, type StoreCategory } from "./storeListing.ts";

export const POPULAR_FILE = new URL("./popularExtensions.json", import.meta.url);
export const POPULAR_MAX_ENTRIES = 24;
export const STORE_ICON_ORIGIN = "https://lh3.googleusercontent.com";

export interface PopularEntry {
  id: string;
  name: string;
  description: string;
  category: StoreCategory;
  iconUrl: string;
}

function isCategory(value: unknown): value is StoreCategory {
  return (STORE_CATEGORIES as readonly unknown[]).includes(value);
}

function entryProblem(entry: Partial<Record<keyof PopularEntry, unknown>>): string | null {
  if (typeof entry.id !== "string" || !EXTENSION_ID_PATTERN.test(entry.id)) return "id is not a 32-letter id of a to p";
  if (typeof entry.name !== "string" || entry.name === "") return "name is empty";
  if (typeof entry.description !== "string") return "description is not a text";
  if (!isCategory(entry.category)) return `category is not one of ${STORE_CATEGORIES.join(", ")}`;
  if (typeof entry.iconUrl !== "string" || !entry.iconUrl.startsWith(`${STORE_ICON_ORIGIN}/`)) {
    return `iconUrl does not start with ${STORE_ICON_ORIGIN}/`;
  }
  return null;
}

export function loadPopularExtensions(file: URL = POPULAR_FILE): PopularEntry[] {
  const entries: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(entries)) throw new Error(`${file.pathname} is not a JSON array`);
  if (entries.length > POPULAR_MAX_ENTRIES) {
    throw new Error(`${file.pathname} holds ${entries.length} entries; the limit is ${POPULAR_MAX_ENTRIES}`);
  }
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    const problem = typeof entry === "object" && entry !== null ? entryProblem(entry) : "not an object";
    if (problem) throw new Error(`${file.pathname} entry ${index}: ${problem}`);
    const { id } = entry as PopularEntry;
    if (seen.has(id)) throw new Error(`${file.pathname} entry ${index}: id ${id} repeats`);
    seen.add(id);
  });
  return entries as PopularEntry[];
}
