// The fake engine keeps its cookie jar in <userDataDir>/Default/Cookies, as
// Chromium does, so a stopped profile keeps its cookies and a copy of the
// folder reads back the same jar (profile-backup-transfer spec 2.6). The file
// is JSON with a format marker. Any other content, such as a real Chromium
// SQLite, is left alone: it is not loaded and never overwritten. Session
// cookies stay in the file too. That is a documented difference: the real
// engine lost them at close (engine/channel.md, Headless cookie read).

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ClearCookiesParams, Cookie, CookieInput, SetCookieResult } from "@antidetect/contracts";
import { CookieJar } from "./cookieJar.ts";

export const FAKE_COOKIE_FORMAT = "antidetect-fake-cookies";
export const FAKE_COOKIE_VERSION = 1;

interface CookieFileBody {
  format: typeof FAKE_COOKIE_FORMAT;
  version: typeof FAKE_COOKIE_VERSION;
  cookies: Cookie[];
}

export function cookieFilePath(userDataDir: string): string {
  return join(userDataDir, "Default", "Cookies");
}

// The cookies of a fake cookie file, or null for a missing file or one that
// is not the fake JSON.
export function readCookieFile(path: string): Cookie[] | null {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`cannot read the fake cookie file ${path}: ${(error as Error).message}`, { cause: error });
  }
  return parseCookieFile(text);
}

function parseCookieFile(text: string): Cookie[] | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON, for example a real SQLite: a foreign file, not an error.
    return null;
  }
  if (typeof body !== "object" || body === null) return null;
  const { format, version, cookies } = body as Partial<CookieFileBody>;
  if (format !== FAKE_COOKIE_FORMAT || version !== FAKE_COOKIE_VERSION || !Array.isArray(cookies)) return null;
  return cookies.filter(isCookie);
}

function isCookie(value: unknown): value is Cookie {
  if (typeof value !== "object" || value === null) return false;
  const cookie = value as Record<string, unknown>;
  return (
    typeof cookie.name === "string" &&
    typeof cookie.value === "string" &&
    typeof cookie.domain === "string" &&
    typeof cookie.path === "string" &&
    typeof cookie.expires === "number"
  );
}

// Write through a temporary file and a rename, so a copy of the folder never
// sees half a file.
export function writeCookieFile(path: string, cookies: Cookie[]): void {
  const body: CookieFileBody = { format: FAKE_COOKIE_FORMAT, version: FAKE_COOKIE_VERSION, cookies };
  mkdirSync(join(path, ".."), { recursive: true });
  const partial = `${path}.partial`;
  writeFileSync(partial, JSON.stringify(body), { mode: 0o600 });
  renameSync(partial, path);
}

// A jar that saves itself after each change while a profile folder is open.
// Navigation cookies arrive through put, setCookies through set and
// clearCookies through remove. clear empties the memory only and closes the
// folder, so a session reset never wipes the file.
export class PersistentCookieJar extends CookieJar {
  private path: string | null = null;

  // Load the jar of userDataDir and save there from now on. A folder that does
  // not exist yet, as in an in-process test, is never created. A foreign
  // Cookies file keeps the jar in memory only. An expired cookie is dropped.
  open(userDataDir: string, nowSeconds: number): void {
    this.clear();
    if (!isDirectory(userDataDir)) return;
    const path = cookieFilePath(userDataDir);
    const stored = readCookieFile(path);
    if (stored === null && existsSync(path)) return;
    for (const cookie of stored ?? []) {
      if (cookie.expires < 0 || cookie.expires > nowSeconds) super.put(cookie);
    }
    this.path = path;
  }

  override put(cookie: Cookie): void {
    super.put(cookie);
    this.save();
  }

  override set(input: CookieInput, nowSeconds: number): SetCookieResult {
    const result = super.set(input, nowSeconds);
    if (result.ok) this.save();
    return result;
  }

  override remove(params: ClearCookiesParams): number {
    const removed = super.remove(params);
    if (removed > 0) this.save();
    return removed;
  }

  override clear(): void {
    super.clear();
    this.path = null;
  }

  private save(): void {
    if (this.path !== null) writeCookieFile(this.path, this.list());
  }
}

function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}
