// Reads the results out of a Chrome Web Store search page (extensions-marketplace spec 2.4).
// The page holds its data as the JSON argument of AF_initDataCallback script calls. One result
// is an array: [0] id, [1] icon URL, [2] name, [3] rating, [4] rating count, [5] cover URL,
// [6] description, [14] user count. Recorded on 2026-12-09, see tests/fixtures/webstore.

import { EXTENSION_ID_PATTERN } from "../extensionId.ts";

export interface ParsedListing {
  id: string;
  name: string;
  description: string;
  iconUrl: string | null;
  users: number | null;
  rating: number | null;
  ratingCount: number | null;
}

export class StoreSearchUnreadableError extends Error {
  constructor(reason: string) {
    super(`The Chrome Web Store search page is not readable: ${reason}.`);
    this.name = "StoreSearchUnreadableError";
  }
}

const DATA_CALLBACK = /AF_initDataCallback\(\{key: '[^']*', hash: '[^']*', data:([\s\S]*?), sideChannel: \{[^}]*\}\}\);<\/script>/g;
const USERS_INDEX = 14;

function dataBlocks(html: string): unknown[] {
  const blocks: unknown[] = [];
  for (const match of html.matchAll(DATA_CALLBACK)) {
    try {
      blocks.push(JSON.parse(match[1] ?? ""));
    } catch (error) {
      if (error instanceof SyntaxError) throw new StoreSearchUnreadableError(`a data block is not JSON (${error.message})`);
      throw error;
    }
  }
  return blocks;
}

function countOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

// Null when the array is not a result. A result needs an id, a name and a description slot.
function listingOf(node: unknown[]): ParsedListing | null {
  const [id, icon, name, rating, ratingCount, , description] = node;
  if (typeof id !== "string" || !EXTENSION_ID_PATTERN.test(id)) return null;
  if (typeof name !== "string" || name === "") return null;
  if (typeof description !== "string" && description !== null) return null;
  return {
    id,
    name,
    description: description ?? "",
    iconUrl: typeof icon === "string" ? icon : null,
    users: countOrNull(node[USERS_INDEX]),
    rating: typeof rating === "number" && Number.isFinite(rating) ? rating : null,
    ratingCount: countOrNull(ratingCount),
  };
}

function collectListings(node: unknown, found: Map<string, ParsedListing>): void {
  if (!Array.isArray(node)) return;
  const listing = listingOf(node);
  if (listing) {
    if (!found.has(listing.id)) found.set(listing.id, listing);
    return;
  }
  for (const child of node) collectListings(child, found);
}

function at(node: unknown, path: number[]): unknown {
  return path.reduce<unknown>((current, index) => (Array.isArray(current) ? current[index] : undefined), node);
}

// The "no results" state: the list that holds the result sections is one empty section.
function isEmptyResultState(block: unknown): boolean {
  const sections = at(block, [0, 0, 0, 5]);
  return Array.isArray(sections) && sections.length === 1 && Array.isArray(sections[0]) && sections[0].length === 0;
}

export function parseSearchPage(html: string): ParsedListing[] {
  const blocks = dataBlocks(html);
  if (blocks.length === 0) throw new StoreSearchUnreadableError("the page has no data block");
  const found = new Map<string, ParsedListing>();
  for (const block of blocks) collectListings(block, found);
  if (found.size > 0) return [...found.values()];
  if (blocks.some(isEmptyResultState)) return [];
  throw new StoreSearchUnreadableError("no data block holds a result array or the empty result state");
}
