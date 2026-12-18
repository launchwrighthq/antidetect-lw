// The store reference forms of marketplace spec 2.9, as the core parser reads them. The search
// field uses this to tell a link or an id from a search text (2.2), so it makes no search call.

const ID_PATTERN = /^[a-p]{32}$/;
const STORE_HOSTS = new Set(["chromewebstore.google.com", "chrome.google.com"]);

// The extension id of a bare id or of a store link with exactly one id segment, else null.
export function storeIdOf(text: string): string | null {
  const trimmed = text.trim();
  if (ID_PATTERN.test(trimmed)) return trimmed;
  const url = parseUrl(trimmed);
  if (url === null) return null;
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!STORE_HOSTS.has(url.hostname)) return null;
  const ids = url.pathname.split("/").filter((segment) => ID_PATTERN.test(segment));
  return ids.length === 1 ? ids[0]! : null;
}

function parseUrl(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    // The URL constructor throws for a text that is no URL. A search text is the common case.
    return null;
  }
}
