// The built-in warm-up site lists (spec 2026-11-22-profile-warmup 2.4): one
// JSON file per locale country plus global.json in app/core/warmup-sites/.
// The loader checks every file at start, so a bad file stops the core with
// its name instead of a robot that browses an empty list.

import { readdirSync, readFileSync } from "node:fs";
import { isWarmupTheme, LOCALES, type WarmupSite, type WarmupSiteList } from "@antidetect/contracts";

export const BUILTIN_SITE_LIST_DIR = new URL("../../warmup-sites/", import.meta.url);
export const CONSENT_PHRASES_FILE = "consent-phrases.json";
export const GLOBAL_COUNTRY = "global";
export const BUILTIN_MIN_SITES = 20;
export const BUILTIN_MIN_THEMES = 4;
export const BUILTIN_MIN_SEARCH_TERMS = 10;

const LOCALE_COUNTRIES: ReadonlySet<string> = new Set(LOCALES.map((locale) => locale.country));
const REGION_NAMES = new Intl.DisplayNames(["en"], { type: "region" });
const CHECKED_AT = /^\d{4}-\d{2}-\d{2}$/;

export interface FieldProblem {
  field: string;
  message: string;
}

export function builtinSiteListId(country: string): string {
  return `builtin:${country}`;
}

export function isSiteListCountry(country: unknown): country is string {
  return typeof country === "string" && (country === GLOBAL_COUNTRY || LOCALE_COUNTRIES.has(country));
}

// "Germany" for DE, "Global" for the global list.
export function siteListCountryName(country: string): string {
  return country === GLOBAL_COUNTRY ? "Global" : (REGION_NAMES.of(country) ?? country);
}

export function isWebUrl(text: unknown): text is string {
  if (typeof text !== "string" || !URL.canParse(text)) return false;
  const url = new URL(text);
  return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
}

// The check of one site entry that user lists share: an http or https URL and
// a known theme. field names the entry, for example sites[3].url.
export function siteEntryProblem(entry: unknown, index: number): FieldProblem | null {
  const field = `sites[${index}]`;
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return { field, message: `${field} must be an object with url and theme` };
  const { url, theme } = entry as Record<string, unknown>;
  if (!isWebUrl(url)) return { field: `${field}.url`, message: `${field}.url must be an http or https URL` };
  if (!isWarmupTheme(theme)) return { field: `${field}.theme`, message: `${field}.theme must be a known theme` };
  return null;
}

function builtinSite(entry: unknown, index: number, file: string): WarmupSite {
  const problem = siteEntryProblem(entry, index);
  if (problem) throw new Error(`${file}: ${problem.message}`);
  const { url, theme, video, videoPath } = entry as Record<string, unknown>;
  if (video !== undefined && typeof video !== "boolean") throw new Error(`${file}: sites[${index}].video must be true or false`);
  if (videoPath !== undefined && (typeof videoPath !== "string" || !videoPath.startsWith("/"))) {
    throw new Error(`${file}: sites[${index}].videoPath must be a path that starts with /`);
  }
  if (video === true && videoPath === undefined) throw new Error(`${file}: sites[${index}] has video true and no videoPath`);
  const site: WarmupSite = { url: url as string, theme: theme as WarmupSite["theme"] };
  if (video === true) Object.assign(site, { video: true, videoPath });
  return site;
}

function stringList(value: unknown, field: string, file: string, min: number): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.trim() === "")) {
    throw new Error(`${file}: ${field} must be an array of non-empty strings`);
  }
  if (value.length < min) throw new Error(`${file}: ${field} holds ${value.length} entries, at least ${min} needed`);
  return [...(value as string[])];
}

// Checks one parsed list file against spec 2.4 and returns the list.
export function parseBuiltinSiteList(data: unknown, file: string): WarmupSiteList {
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error(`${file}: the file must hold one JSON object`);
  const fields = data as Record<string, unknown>;
  const { country, language, searchEngine, checkedAt } = fields;
  if (!isSiteListCountry(country)) throw new Error(`${file}: country must be a locale country or global`);
  const expected = country === GLOBAL_COUNTRY ? "global.json" : `${country}.json`;
  if (file !== expected) throw new Error(`${file}: a list of country ${country} belongs in ${expected}`);
  if (typeof language !== "string" || !/^[a-z]{2,3}$/.test(language)) throw new Error(`${file}: language must be a primary language subtag such as de`);
  if (!isWebUrl(searchEngine)) throw new Error(`${file}: searchEngine must be an http or https URL`);
  if (checkedAt !== null && (typeof checkedAt !== "string" || !CHECKED_AT.test(checkedAt))) throw new Error(`${file}: checkedAt must be null or a date YYYY-MM-DD`);
  const searchTerms = stringList(fields.searchTerms, "searchTerms", file, BUILTIN_MIN_SEARCH_TERMS);
  if (!Array.isArray(fields.sites)) throw new Error(`${file}: sites must be an array`);
  const sites = fields.sites.map((entry, index) => builtinSite(entry, index, file));
  if (sites.length < BUILTIN_MIN_SITES) throw new Error(`${file}: sites holds ${sites.length} entries, at least ${BUILTIN_MIN_SITES} needed`);
  const themes = new Set(sites.map((site) => site.theme)).size;
  if (themes < BUILTIN_MIN_THEMES) throw new Error(`${file}: sites cover ${themes} themes, at least ${BUILTIN_MIN_THEMES} needed`);
  return {
    id: builtinSiteListId(country),
    name: siteListCountryName(country),
    country,
    builtIn: true,
    language,
    searchEngine,
    searchTerms,
    sites,
    checkedAt: checkedAt as string | null,
  };
}

// Every list file of dir, sorted by name. Throws with the file name on a file
// that is not valid JSON or breaks a rule of 2.4.
export function loadBuiltinSiteLists(dir: URL = BUILTIN_SITE_LIST_DIR): WarmupSiteList[] {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json") && name !== CONSENT_PHRASES_FILE)
    .sort();
  const lists = files.map((file) => {
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
    } catch (error) {
      throw new Error(`${file}: the file is not valid JSON`, { cause: error });
    }
    return parseBuiltinSiteList(data, file);
  });
  return lists.sort((a, b) => a.name.localeCompare(b.name, "en"));
}
