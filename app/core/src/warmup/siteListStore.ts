// The warm-up site lists (spec 2026-11-22-profile-warmup 2.4, 2.14): the
// read-only built-in lists from siteLists.ts and the user lists of the
// warmup_site_lists table. A user list takes its language from the first
// locale of its country and the search engine of the built-in list of that
// country.

import { randomUUID } from "node:crypto";
import type { Db } from "@antidetect/profiles";
import {
  LOCALES,
  WARMUP_LOGIN_WALL_WARN_SESSIONS,
  WARMUP_THEMES,
  type WarmupLoginWallSite,
  type WarmupSite,
  type WarmupSiteList,
  type WarmupSiteListInput,
  type WarmupSiteListSummary,
  type WarmupTheme,
} from "@antidetect/contracts";
import { conflict, notFound, unprocessable } from "../errors.ts";
import type { WarmupLoginWallStore } from "./loginWallStore.ts";
import { primaryLanguage } from "./phrases.ts";
import { GLOBAL_COUNTRY, isSiteListCountry, siteEntryProblem, type FieldProblem } from "./siteLists.ts";

export const MAX_USER_LIST_SITES = 500;
export const MAX_USER_LIST_NAME = 100;
export const MAX_USER_LIST_SEARCH_TERMS = 100;

interface SiteListRow {
  id: string;
  name: string;
  country: string;
  language: string;
  search_terms_json: string;
  sites_json: string;
  created_at: string;
  updated_at: string;
}

function refuse(problem: FieldProblem): never {
  throw unprocessable(problem.message, { code: "invalid_site_list", fields: { field: problem.field } });
}

function checkSearchTerms(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((term) => typeof term !== "string" || term.trim() === "")) {
    refuse({ field: "searchTerms", message: "searchTerms must be an array of non-empty strings" });
  }
  if (value.length > MAX_USER_LIST_SEARCH_TERMS) refuse({ field: "searchTerms", message: `searchTerms holds more than ${MAX_USER_LIST_SEARCH_TERMS} terms` });
  return (value as string[]).map((term) => term.trim());
}

function checkSites(value: unknown): WarmupSite[] {
  if (!Array.isArray(value) || value.length === 0) refuse({ field: "sites", message: "sites must hold at least one site" });
  if (value.length > MAX_USER_LIST_SITES) refuse({ field: "sites", message: `sites holds more than ${MAX_USER_LIST_SITES} sites` });
  return value.map((entry: unknown, index) => {
    const problem = siteEntryProblem(entry, index);
    if (problem) refuse(problem);
    const { url, theme } = entry as { url: string; theme: WarmupTheme };
    return { url, theme };
  });
}

// Checks a list body from the API. A refusal is 422 invalid_site_list with
// the bad field in the field body key.
export function validateSiteListInput(body: unknown): WarmupSiteListInput {
  if (typeof body !== "object" || body === null || Array.isArray(body)) refuse({ field: "body", message: "the site list body must be a JSON object" });
  const fields = body as Record<string, unknown>;
  const name = typeof fields.name === "string" ? fields.name.trim() : "";
  if (name === "") refuse({ field: "name", message: "name must be a non-empty text" });
  if (name.length > MAX_USER_LIST_NAME) refuse({ field: "name", message: `name is longer than ${MAX_USER_LIST_NAME} characters` });
  if (!isSiteListCountry(fields.country)) refuse({ field: "country", message: "country must be a locale country or global" });
  const sites = checkSites(fields.sites);
  return { name, country: fields.country, sites, searchTerms: checkSearchTerms(fields.searchTerms) };
}

function languageOf(country: string): string {
  if (country === GLOBAL_COUNTRY) return "en";
  const locale = LOCALES.find((entry) => entry.country === country);
  if (!locale) throw new Error(`no locale for country ${country}`);
  return primaryLanguage(locale.id);
}

function themesOf(sites: readonly WarmupSite[]): WarmupTheme[] {
  const present = new Set(sites.map((site) => site.theme));
  return WARMUP_THEMES.filter((theme) => present.has(theme));
}

// streaks holds the list site hosts at the warning threshold or above.
function loginWallsOf(sites: readonly WarmupSite[], streaks: ReadonlyMap<string, number>): WarmupLoginWallSite[] {
  return sites.flatMap((site) => {
    const sessions = streaks.get(new URL(site.url).hostname);
    return sessions === undefined ? [] : [{ url: site.url, sessions }];
  });
}

function summaryOf(list: WarmupSiteList, streaks: ReadonlyMap<string, number>): WarmupSiteListSummary {
  return {
    id: list.id,
    name: list.name,
    country: list.country,
    builtIn: list.builtIn,
    themes: themesOf(list.sites),
    videoThemes: themesOf(list.sites.filter((site) => site.video === true)),
    siteCount: list.sites.length,
    checkedAt: list.checkedAt,
    loginWalls: loginWallsOf(list.sites, streaks),
  };
}

export class WarmupSiteListStore {
  private readonly builtins: ReadonlyMap<string, WarmupSiteList>;

  constructor(
    private readonly db: Db,
    builtins: readonly WarmupSiteList[],
    private readonly loginWalls: Pick<WarmupLoginWallStore, "streaks">,
  ) {
    this.builtins = new Map(builtins.map((list) => [list.id, list]));
  }

  private toList(row: SiteListRow): WarmupSiteList {
    return {
      id: row.id,
      name: row.name,
      country: row.country,
      builtIn: false,
      language: row.language,
      searchEngine: this.searchEngineOf(row.country),
      searchTerms: JSON.parse(row.search_terms_json) as string[],
      sites: JSON.parse(row.sites_json) as WarmupSite[],
      checkedAt: null,
    };
  }

  private searchEngineOf(country: string): string | null {
    for (const list of this.builtins.values()) if (list.country === country) return list.searchEngine;
    return null;
  }

  private userRow(id: string): SiteListRow | null {
    return (this.db.prepare("SELECT * FROM warmup_site_lists WHERE id = ?").get(id) as SiteListRow | undefined) ?? null;
  }

  private userLists(country?: string): WarmupSiteList[] {
    const order = "ORDER BY name COLLATE NOCASE, id";
    const rows = (
      country === undefined
        ? this.db.prepare(`SELECT * FROM warmup_site_lists ${order}`).all()
        : this.db.prepare(`SELECT * FROM warmup_site_lists WHERE country = ? ${order}`).all(country)
    ) as SiteListRow[];
    return rows.map((row) => this.toList(row));
  }

  // Built-in lists first, then the user lists by name.
  list(): WarmupSiteListSummary[] {
    const streaks = this.loginWalls.streaks(WARMUP_LOGIN_WALL_WARN_SESSIONS);
    return [...this.builtins.values(), ...this.userLists()].map((list) => summaryOf(list, streaks));
  }

  get(id: string): WarmupSiteList {
    const builtin = this.builtins.get(id);
    if (builtin) return builtin;
    const row = this.userRow(id);
    if (!row) throw notFound(`no warm-up site list ${id}`);
    return this.toList(row);
  }

  create(body: unknown): WarmupSiteList {
    const input = validateSiteListInput(body);
    const now = new Date().toISOString();
    const row: SiteListRow = {
      id: `sitelist-${randomUUID()}`,
      name: input.name,
      country: input.country,
      language: languageOf(input.country),
      search_terms_json: JSON.stringify(input.searchTerms ?? []),
      sites_json: JSON.stringify(input.sites),
      created_at: now,
      updated_at: now,
    };
    this.db
      .prepare(
        `INSERT INTO warmup_site_lists (id, name, country, language, search_terms_json, sites_json, created_at, updated_at)
         VALUES (@id, @name, @country, @language, @search_terms_json, @sites_json, @created_at, @updated_at)`,
      )
      .run(row);
    return this.toList(row);
  }

  private editable(id: string): SiteListRow {
    if (this.builtins.has(id)) throw conflict(`the built-in list ${id} is read-only; create a user list to change it`, { code: "read_only" });
    const row = this.userRow(id);
    if (!row) throw notFound(`no warm-up site list ${id}`);
    return row;
  }

  update(id: string, body: unknown): WarmupSiteList {
    const existing = this.editable(id);
    const input = validateSiteListInput(body);
    const row: SiteListRow = {
      ...existing,
      name: input.name,
      country: input.country,
      language: languageOf(input.country),
      search_terms_json: JSON.stringify(input.searchTerms ?? []),
      sites_json: JSON.stringify(input.sites),
      updated_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        `UPDATE warmup_site_lists SET name = @name, country = @country, language = @language,
           search_terms_json = @search_terms_json, sites_json = @sites_json, updated_at = @updated_at WHERE id = @id`,
      )
      .run(row);
    return this.toList(row);
  }

  // inUse answers whether an active plan names the list.
  delete(id: string, inUse: (id: string) => boolean): void {
    this.editable(id);
    if (inUse(id)) throw conflict(`the site list ${id} is in an active warm-up plan; stop the plan first`, { code: "in_use" });
    this.db.prepare("DELETE FROM warmup_site_lists WHERE id = ?").run(id);
  }

  // The built-in and the user lists of one country, built-in first.
  forCountry(country: string): WarmupSiteList[] {
    const builtins = [...this.builtins.values()].filter((list) => list.country === country);
    return [...builtins, ...this.userLists(country)];
  }
}
