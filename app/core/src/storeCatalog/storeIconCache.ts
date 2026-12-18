// The store icon cache (extensions-marketplace spec 2.5, D4, R6). An icon is fetched from the
// icon host only, at 128 px, and kept in <dataDir>/extensions/.store-icons/<id>. The folder is a
// local file cache that each core process rebuilds. No answer of another route depends on it.

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EXTENSION_ID_PATTERN } from "../extensionId.ts";
import { STORE_ICON_ORIGIN } from "./popularExtensions.ts";
import { PAGE_DEADLINES } from "./storePageClient.ts";
import {
  readBodyUpTo,
  storeRequest,
  WebStoreStatusError,
  WebStoreTimeoutError,
  WebStoreUnreachableError,
  type StoreDeadlines,
} from "./storeRequest.ts";

export const ICON_MAX_BYTES = 1024 * 1024;
export const ICON_FRESH_MS = 7 * 24 * 60 * 60 * 1000;
const ICON_SIZE_SUFFIX = "=s128";
const ICON_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export interface StoreIcon {
  bytes: Buffer;
  contentType: string;
}

// An icon the cache cannot serve: no URL, a refused host, a refused type or size.
export class StoreIconError extends Error {
  constructor(id: string, reason: string) {
    super(`No store icon for extension ${id}: ${reason}.`);
    this.name = "StoreIconError";
  }
}

export interface StoreIconCacheDeps {
  dir: string;
  // The icon URL of the popular file or of store_listings, with no network call.
  knownIconUrl: (id: string) => string | null;
  // The og:image of the detail page. It writes the store_listings row.
  detailIconUrl: (id: string) => Promise<string | null>;
  chromeVersion: () => string;
  now: () => Date;
  // A test passes the origin of its fake image host.
  iconOrigin?: string;
  deadlines?: StoreDeadlines;
}

export interface StoreIconCache {
  // Throws a StoreIconError or a WebStore error when no icon can be served.
  icon(id: string): Promise<StoreIcon>;
}

export function isStoreIconFailure(error: unknown): boolean {
  return (
    error instanceof StoreIconError ||
    error instanceof WebStoreStatusError ||
    error instanceof WebStoreTimeoutError ||
    error instanceof WebStoreUnreachableError
  );
}

function imageType(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

// The store appends its own size and crop options after "=", such as "=s128-rj-sc0x00ffffff".
function sizedIconUrl(url: URL): string {
  return `${url.origin}${url.pathname.replace(/=[^/]*$/, "")}${ICON_SIZE_SUFFIX}`;
}

export function createStoreIconCache(deps: StoreIconCacheDeps): StoreIconCache {
  const iconOrigin = deps.iconOrigin ?? STORE_ICON_ORIGIN;
  const deadlines = deps.deadlines ?? PAGE_DEADLINES;
  // One fetch per id at a time in this process.
  const fetching = new Map<string, Promise<StoreIcon>>();
  const fileOf = (id: string): string => join(deps.dir, id);

  async function stored(id: string): Promise<{ icon: StoreIcon; ageMs: number } | null> {
    try {
      const [bytes, info] = await Promise.all([readFile(fileOf(id)), stat(fileOf(id))]);
      const contentType = imageType(bytes);
      return contentType ? { icon: { bytes, contentType }, ageMs: deps.now().getTime() - info.mtimeMs } : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async function store(id: string, bytes: Buffer): Promise<void> {
    await mkdir(deps.dir, { recursive: true });
    const temporary = join(deps.dir, `.${id}.${randomUUID()}.tmp`);
    await writeFile(temporary, bytes);
    await rename(temporary, fileOf(id));
  }

  async function fetchImage(id: string, iconUrl: string): Promise<StoreIcon> {
    const url = URL.canParse(iconUrl) ? new URL(iconUrl) : null;
    if (url === null || url.origin !== iconOrigin) throw new StoreIconError(id, `the icon URL ${iconUrl} is not on ${iconOrigin}`);
    const subject = `the icon of extension ${id}`;
    const request = { fetch, url: sizedIconUrl(url), chromeVersion: deps.chromeVersion(), deadlines, subject };
    return storeRequest(request, async (response) => {
      if (response.status !== 200) throw new WebStoreStatusError(response.status, subject);
      const declared = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      if (!ICON_TYPES.has(declared)) throw new StoreIconError(id, `the content type ${declared || "none"} is not PNG, JPEG or WebP`);
      const bytes = await readBodyUpTo(response, ICON_MAX_BYTES);
      if (bytes === null) throw new StoreIconError(id, `the image is larger than ${ICON_MAX_BYTES} bytes`);
      const contentType = imageType(bytes);
      if (contentType === null) throw new StoreIconError(id, "the body is not a PNG, JPEG or WebP image");
      return { bytes, contentType };
    });
  }

  // A known URL that the icon host no longer serves is stale, so the detail page gives the new one.
  async function fetchIcon(id: string): Promise<StoreIcon> {
    const known = deps.knownIconUrl(id);
    if (known !== null) {
      try {
        return await fetchImage(id, known);
      } catch (error) {
        if (!(error instanceof WebStoreStatusError)) throw error;
      }
    }
    const detail = await deps.detailIconUrl(id);
    if (detail === null) throw new StoreIconError(id, "the store names no icon for this id");
    if (detail === known) throw new StoreIconError(id, `the icon host does not serve ${known}`);
    return fetchImage(id, detail);
  }

  function refresh(id: string): Promise<StoreIcon> {
    const running = fetching.get(id);
    if (running) return running;
    const started = fetchIcon(id)
      .then(async (icon) => {
        await store(id, icon.bytes);
        return icon;
      })
      .finally(() => fetching.delete(id));
    fetching.set(id, started);
    return started;
  }

  function refreshInBackground(id: string): void {
    refresh(id).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(`refresh of the store icon of extension ${id} failed: ${reason}\n`);
    });
  }

  return {
    async icon(id) {
      if (!EXTENSION_ID_PATTERN.test(id)) throw new StoreIconError(id, "not a Chrome extension id");
      const held = await stored(id);
      if (held === null) return refresh(id);
      if (held.ageMs >= ICON_FRESH_MS) refreshInBackground(id);
      return held.icon;
    },
  };
}
