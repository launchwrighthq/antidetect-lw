// Chrome Web Store references (extensions-marketplace spec 2.9): a bare id, or a link of a store
// host whose path holds exactly one id segment. Any other text gives null.

import { EXTENSION_ID_PATTERN } from "./extensionId.ts";

const STORE_HOSTS = new Set(["chromewebstore.google.com", "chrome.google.com"]);

export function parseStoreRef(text: string): string | null {
  const trimmed = text.trim();
  if (EXTENSION_ID_PATTERN.test(trimmed)) return trimmed;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!STORE_HOSTS.has(url.hostname)) return null;
  const ids = url.pathname.split("/").filter((segment) => EXTENSION_ID_PATTERN.test(segment));
  return ids.length === 1 ? (ids[0] ?? null) : null;
}

export class InvalidStoreRefError extends Error {
  constructor(text: string) {
    super(`Not a Chrome Web Store link or an extension id: ${text}`);
    this.name = "InvalidStoreRefError";
  }
}

export function requireStoreRef(text: string): string {
  const id = parseStoreRef(text);
  if (id === null) throw new InvalidStoreRefError(text);
  return id;
}
