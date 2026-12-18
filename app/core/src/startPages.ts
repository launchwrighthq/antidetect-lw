// Start pages of a profile (organisation spec 2.9, D9, D10, R1): the check of the
// saved list, and the step that opens the list in new tabs after a launch.

import type { TabInfo } from "@antidetect/contracts";
import type { AutomationClient } from "@antidetect/engine-host";
import { unprocessable } from "./errors.ts";

export const MAX_START_PAGES = 10;
export const MAX_START_PAGE_LENGTH = 2048;
export const START_PAGES_LIMIT_MS = 5000;

// The tab Chrome opens on a launch with no restored session.
const EMPTY_TAB_URLS = new Set(["about:blank", "chrome://newtab/"]);

// A scheme followed by digits only is a bare host with a port, such as
// localhost:3000, which the URL parser reads as the scheme "localhost".
const SCHEME = /^([a-z][a-z0-9+.-]*):(.*)$/is;
const PORT_THEN_PATH = /^\d+(?:[/?#]|$)/;

export interface StartPagesResult {
  opened: string[];
  skipped: string[];
  failed: { url: string; message: string }[];
}

export type StartPagesAutomation = Pick<AutomationClient, "listTabs" | "newTab" | "closeTab">;

function refuse(message: string, fields: Record<string, unknown>) {
  return unprocessable(message, { code: "invalid_start_page", fields });
}

function parseUrl(text: string): URL | null {
  return URL.canParse(text) ? new URL(text) : null;
}

function normalizeEntry(entry: unknown): string {
  if (typeof entry !== "string") throw refuse("a start page is a URL string", { entry });
  const text = entry.trim();
  if (text.length === 0) throw refuse("a start page is empty", { entry });
  if (text.length > MAX_START_PAGE_LENGTH) {
    throw refuse(`a start page is longer than ${MAX_START_PAGE_LENGTH} characters`, { entry });
  }
  const scheme = SCHEME.exec(text);
  const bare = scheme === null || PORT_THEN_PATH.test(scheme[2] ?? "");
  const url = parseUrl(bare ? `https://${text}` : text);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:") || url.hostname === "") {
    throw refuse(`start page ${text} is not an http or https URL`, { entry });
  }
  if (url.href.length > MAX_START_PAGE_LENGTH) {
    throw refuse(`start page ${text} is longer than ${MAX_START_PAGE_LENGTH} characters`, { entry });
  }
  return url.href;
}

// A bare host or path gets https://. Every other scheme is refused with 422.
export function normalizeStartPages(input: unknown): string[] {
  if (!Array.isArray(input)) throw refuse("startPages is a list of URLs", { entry: input });
  if (input.length > MAX_START_PAGES) {
    throw refuse(`a profile holds at most ${MAX_START_PAGES} start pages, not ${input.length}`, {
      count: input.length,
    });
  }
  return input.map(normalizeEntry);
}

class StartPagesTimeoutError extends Error {
  constructor(limitMs: number) {
    super(`the start pages passed their ${limitMs} ms limit`);
    this.name = "StartPagesTimeoutError";
  }
}

// One engine call, refused once the shared deadline passes.
async function beforeDeadline<T>(run: () => Promise<T>, deadline: number, limitMs: number): Promise<T> {
  const left = deadline - Date.now();
  if (left <= 0) throw new StartPagesTimeoutError(limitMs);
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new StartPagesTimeoutError(limitMs)), left);
  });
  try {
    return await Promise.race([run(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withoutFragment(url: string): string {
  const parsed = parseUrl(url);
  if (parsed === null) return url;
  parsed.hash = "";
  return parsed.href;
}

// Open each page in a new tab, the first one in the foreground, and skip a page
// that a restored tab already shows. A failure lands in failed and never throws.
export async function openStartPages(
  automation: StartPagesAutomation,
  pages: string[],
  limitMs = START_PAGES_LIMIT_MS,
): Promise<StartPagesResult> {
  const result: StartPagesResult = { opened: [], skipped: [], failed: [] };
  if (pages.length === 0) return result;
  const deadline = Date.now() + limitMs;
  let tabs: TabInfo[];
  try {
    tabs = await beforeDeadline(() => automation.listTabs(), deadline, limitMs);
  } catch (error) {
    const message = `listTabs failed: ${messageOf(error)}`;
    result.failed = pages.map((url) => ({ url, message }));
    return result;
  }
  const shown = new Set(tabs.map((tab) => withoutFragment(tab.url)));
  for (const url of pages) {
    if (shown.has(withoutFragment(url))) {
      result.skipped.push(url);
      continue;
    }
    const foreground = result.opened.length === 0;
    try {
      await beforeDeadline(() => automation.newTab({ url, window: false, foreground }), deadline, limitMs);
      result.opened.push(url);
      shown.add(withoutFragment(url));
    } catch (error) {
      result.failed.push({ url, message: messageOf(error) });
    }
  }
  const [only] = tabs;
  if (tabs.length === 1 && only && EMPTY_TAB_URLS.has(only.url) && result.opened.length > 0) {
    try {
      await beforeDeadline(() => automation.closeTab(only.id), deadline, limitMs);
    } catch (error) {
      result.failed.push({ url: only.url, message: `the empty start tab stayed open: ${messageOf(error)}` });
    }
  }
  return result;
}
