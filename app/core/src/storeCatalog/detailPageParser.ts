// Reads the Open Graph tags of a Chrome Web Store detail page (extensions-marketplace spec 2.5
// step 2): og:image is the icon, og:title the name with the suffix " - Chrome Web Store".

export interface DetailListing {
  name: string;
  description: string;
  iconUrl: string;
}

const META_TAG = /<meta\s+property="og:(\w+)"\s+content="([^"]*)"/g;
const TITLE_SUFFIX = " - Chrome Web Store";
const NAMED_ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(Number.parseInt(body.slice(1), 10));
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
}

// Null when the page is no listing. The page of an unknown id has the title "Chrome Web Store"
// and the store's own banner as og:image (measured 2026-12-09).
export function parseDetailPage(html: string): DetailListing | null {
  const tags = new Map<string, string>();
  for (const match of html.matchAll(META_TAG)) tags.set(match[1] ?? "", decodeEntities(match[2] ?? ""));
  const iconUrl = tags.get("image");
  const title = tags.get("title");
  if (!iconUrl || !title || !title.endsWith(TITLE_SUFFIX)) return null;
  const name = title.slice(0, -TITLE_SUFFIX.length);
  return name === "" ? null : { name, description: tags.get("description") ?? "", iconUrl };
}
