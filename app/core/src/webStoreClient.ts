// Chrome Web Store client on Google's update service (profile-extensions spec 2.7, 2.9, D6;
// extensions-marketplace spec 2.9, 2.10). The default fetch is Node's global fetch, which reads
// no proxy env and holds no proxy agent, so a request goes over the machine's direct connection.
// No profile proxy applies.

import { compareChromeVersions } from "./extensionManifest.ts";
import { ExtensionRefusalError, refusals } from "./extensionRefusal.ts";
import { readBodyUpTo, storeRequest, WebStoreStatusError, type StoreDeadlines } from "./storeCatalog/storeRequest.ts";
import { ARCHIVE_LIMITS } from "./zipArchive.ts";

// Chromium's own Web Store update URL (extensions/common/extension_urls.cc).
export const WEB_STORE_UPDATE_URL = "https://clients2.google.com/service/update2/crx";

// A package can be 100 MB, so its body gets the longer total (extensions-marketplace spec 2.10).
export const PACKAGE_DEADLINES: StoreDeadlines = { firstByteMs: 30_000, totalMs: 120_000 };

// A refused package or update check. 204 means no version for this Chrome, 404 an unknown id.
export class WebStoreHttpError extends WebStoreStatusError {
  readonly extensionId: string;
  // The prodversion of the request, absent when the status is not the cause.
  readonly chromeVersion: string | null;

  constructor(status: number, extensionId: string, detail?: string, chromeVersion: string | null = null) {
    super(status, `extension ${extensionId}`, detail);
    this.name = "WebStoreHttpError";
    this.extensionId = extensionId;
    this.chromeVersion = chromeVersion;
  }
}

export interface WebStoreClient {
  download(id: string, prodversion: string): Promise<Buffer>;
  latestVersion(id: string, currentVersion: string, prodversion: string): Promise<{ version: string; codebase: string } | null>;
}

export interface WebStoreClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  maxBytes?: number;
  // A test passes short deadlines.
  deadlines?: StoreDeadlines;
}

export function webStoreDownloadUrl(id: string, prodversion: string, base = WEB_STORE_UPDATE_URL): string {
  return `${base}?response=redirect&prodversion=${prodversion}&acceptformat=crx3&x=id%3D${id}%26uc`;
}

export function webStoreUpdateCheckUrl(id: string, version: string, prodversion: string, base = WEB_STORE_UPDATE_URL): string {
  return `${base}?response=updatecheck&prodversion=${prodversion}&acceptformat=crx3&x=id%3D${id}%26v%3D${version}%26uc`;
}

async function readCapped(response: Response, maxBytes: number): Promise<Buffer> {
  const bytes = await readBodyUpTo(response, maxBytes);
  if (bytes === null) throw new ExtensionRefusalError(refusals.tooLarge("package", maxBytes));
  return bytes;
}

function attributes(tag: string): Map<string, string> {
  return new Map([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map((match) => [match[1] ?? "", match[2] ?? ""]));
}

// Reads the <updatecheck> of the app element for `id` from a gupdate protocol 2.0 answer.
export function parseUpdateCheck(xml: string, id: string): { status: string; version?: string; codebase?: string } | null {
  for (const app of xml.matchAll(/<app\b([^>]*)>([\s\S]*?)<\/app>/g)) {
    if (attributes(app[1] ?? "").get("appid") !== id) continue;
    const check = /<updatecheck\b([^>]*)\/?>/.exec(app[2] ?? "");
    if (!check) return null;
    const attrs = attributes(check[1] ?? "");
    return { status: attrs.get("status") ?? "", version: attrs.get("version"), codebase: attrs.get("codebase") };
  }
  return null;
}

export function createWebStoreClient(options: WebStoreClientOptions = {}): WebStoreClient {
  const base = options.baseUrl ?? WEB_STORE_UPDATE_URL;
  const fetchFn = options.fetch ?? fetch;
  const maxBytes = options.maxBytes ?? ARCHIVE_LIMITS.maxPackageBytes;
  const deadlines = options.deadlines ?? PACKAGE_DEADLINES;

  function get<T>(url: string, id: string, prodversion: string, read: (response: Response) => Promise<T>): Promise<T> {
    const request = { fetch: fetchFn, url, chromeVersion: prodversion, deadlines, subject: `extension ${id}` };
    return storeRequest(request, async (response) => {
      if (response.status !== 200) throw new WebStoreHttpError(response.status, id, undefined, prodversion);
      return read(response);
    });
  }

  return {
    download: (id, prodversion) =>
      get(webStoreDownloadUrl(id, prodversion, base), id, prodversion, (response) => readCapped(response, maxBytes)),

    latestVersion: (id, currentVersion, prodversion) =>
      get(webStoreUpdateCheckUrl(id, currentVersion, prodversion, base), id, prodversion, async (response) => {
        const check = parseUpdateCheck(await response.text(), id);
        if (!check) throw new WebStoreHttpError(response.status, id, "the answer has no update check for this id");
        if (check.status === "noupdate") return null;
        if (check.status !== "ok" || !check.version || !check.codebase) {
          throw new WebStoreHttpError(response.status, id, `update check status ${check.status || "missing"}`);
        }
        if (compareChromeVersions(check.version, currentVersion) <= 0) return null;
        return { version: check.version, codebase: check.codebase };
      }),
  };
}
