// Profile warm-up (spec docs/specs/2026-11-22-profile-warmup.md): the plan
// body and its validation (2.3, 2.14), the gate and stop codes (2.8, 2.9), and
// the plan, session, event and site list shapes the core and the UI share.
// Every time is ISO 8601 UTC text.

import { isLaunchDisplay, type LaunchDisplay } from "./launchDisplay.ts";

export const WARMUP_THEMES = ["news", "reference", "shopping", "weather", "sport", "entertainment", "video", "tech", "travel", "food"] as const;

export type WarmupTheme = (typeof WARMUP_THEMES)[number];

export const WARMUP_COOKIE_BANNERS = ["accept", "reject", "mixed"] as const;

export type WarmupCookieBanners = (typeof WARMUP_COOKIE_BANNERS)[number];

// HH:MM in the time zone of the profile.
export interface WarmupWindow {
  start: string;
  end: string;
}

// themes holds the enabled themes; absent means every theme.
export interface WarmupPlanRequest {
  profileIds: string[];
  siteListIds?: string[];
  global?: boolean;
  minutesPerDay?: number;
  days?: number;
  window?: WarmupWindow;
  startNow?: boolean;
  display?: LaunchDisplay;
  cookieBanners?: WarmupCookieBanners;
  search?: boolean;
  video?: boolean;
  themes?: WarmupTheme[];
}

export interface WarmupPlanSettings {
  siteListIds: string[];
  global: boolean;
  minutesPerDay: number;
  days: number;
  window: WarmupWindow;
  startNow: boolean;
  display: LaunchDisplay;
  cookieBanners: WarmupCookieBanners;
  search: boolean;
  video: boolean;
  themes: WarmupTheme[];
}

export const WARMUP_PLAN_DEFAULTS: Readonly<WarmupPlanSettings> = Object.freeze({
  siteListIds: [],
  global: true,
  minutesPerDay: 20,
  days: 5,
  window: { start: "09:00", end: "22:00" },
  startNow: true,
  display: "hidden",
  cookieBanners: "mixed",
  search: true,
  video: false,
  themes: [...WARMUP_THEMES],
});

export const WARMUP_MINUTES_PER_DAY = { min: 5, max: 120 } as const;
export const WARMUP_DAYS = { min: 1, max: 30 } as const;
// The window is at least minutesPerDay plus this many minutes long.
export const WARMUP_WINDOW_SLACK_MINUTES = 10;

export type WarmupPlanValidation =
  | { ok: true; profileIds: string[]; siteListIds: string[]; settings: WarmupPlanSettings }
  | { ok: false; field: string; message: string };

export type WarmupGateCode =
  | "no_proxy"
  | "tor_unsupported"
  | "proxy_failed"
  | "geo_mismatch"
  | "no_site_list"
  | "display_unavailable"
  | "self_test_failed"
  | "already_warming";

export type WarmupStopReason = "captcha" | "login_wall" | "proxy_failed" | "geo_mismatch" | "navigation_failed" | "stopped_by_user" | WarmupGateCode;

export type WarmupSessionState = "due" | "claimed" | "running" | "paused" | "done" | "stopped" | "failed" | "interrupted" | "missed";

export type WarmupPlanState = "active" | "done" | "stopped";

export interface WarmupVerdict {
  profileId: string;
  ok: boolean;
  code?: WarmupGateCode;
  message?: string;
  localeCountry: string | null;
  exitCountry: string | null;
}

export type WarmupEventKind =
  | "session_start"
  | "navigate"
  | "search"
  | "click"
  | "scroll"
  | "cookie_banner"
  | "video"
  | "login_wall"
  | "stop"
  | "session_end";

// path carries no query string; detail carries no cookie or form value (2.9).
export interface WarmupEvent {
  id: string;
  planId: string;
  sessionId: string;
  profileId: string;
  at: string;
  kind: WarmupEventKind;
  host: string | null;
  path: string | null;
  detail: string | null;
  hasScreenshot: boolean;
}

export interface WarmupEventPage {
  events: WarmupEvent[];
  cursor: string | null;
}

export interface WarmupSession {
  id: string;
  planId: string;
  profileId: string;
  day: number;
  state: WarmupSessionState;
  dueAt: string;
  windowEndAt: string;
  budgetMs: number;
  spentMs: number;
  pages: number;
  hosts: string[];
  cookieCount: number | null;
  stopReason: WarmupStopReason | null;
  startedAt: string | null;
  endedAt: string | null;
}

export interface WarmupProfileProgress {
  profileId: string;
  done: number;
  total: number;
  minutes: number;
  distinctHosts: number;
  cookieCount: number | null;
  lastStopReason: WarmupStopReason | null;
  paused: boolean;
  nextAt: string | null;
}

export interface WarmupPlan {
  id: string;
  createdAt: string;
  state: WarmupPlanState;
  profileIds: string[];
  siteListIds: string[];
  settings: WarmupPlanSettings;
  progress: WarmupProfileProgress[];
}

export interface WarmupPlanDetail extends WarmupPlan {
  sessions: WarmupSession[];
}

// The warmup field of a profile summary (2.12).
export interface ProfileWarmupSummary {
  planId: string;
  state: "scheduled" | "running" | "paused" | "done";
  done: number;
  total: number;
  nextAt: string | null;
}

export interface WarmupSite {
  url: string;
  theme: WarmupTheme;
  video?: boolean;
  videoPath?: string;
}

// country is ISO 3166-1 alpha-2, or "global".
export interface WarmupSiteList {
  id: string;
  name: string;
  country: string;
  builtIn: boolean;
  language: string;
  searchEngine: string | null;
  searchTerms: string[];
  sites: WarmupSite[];
  checkedAt: string | null;
}

export interface WarmupSiteListSummary {
  id: string;
  name: string;
  country: string;
  builtIn: boolean;
  themes: WarmupTheme[];
  // The themes of the entries with video: true (spec 2.6.2).
  videoThemes: WarmupTheme[];
  siteCount: number;
  checkedAt: string | null;
  // The entries that gave a login wall on WARMUP_LOGIN_WALL_WARN_SESSIONS or
  // more sessions in a row (spec 3.5, row M1).
  loginWalls: WarmupLoginWallSite[];
}

export const WARMUP_LOGIN_WALL_WARN_SESSIONS = 3;

// sessions counts the sessions in a row that met a login wall on url.
export interface WarmupLoginWallSite {
  url: string;
  sessions: number;
}

export interface WarmupSiteListInput {
  name: string;
  country: string;
  sites: Array<{ url: string; theme: WarmupTheme }>;
  searchTerms?: string[];
}

// The phrases of one language: banner accept and reject, video play, and the
// link deny words of 2.5.
export interface WarmupPhraseSet {
  accept: string[];
  reject: string[];
  play: string[];
  deny: string[];
}

// Keyed by the primary language subtag, for example "de" or "en".
export type WarmupPhrases = Record<string, WarmupPhraseSet>;

export function isWarmupTheme(value: unknown): value is WarmupTheme {
  return typeof value === "string" && (WARMUP_THEMES as readonly string[]).includes(value);
}

// Minutes since midnight of an HH:MM time, or undefined for another text.
export function parseWarmupTime(text: unknown): number | undefined {
  if (typeof text !== "string") return undefined;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  return Number(match[1]) * 60 + Number(match[2]);
}

class PlanFieldError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

function refuse(field: string, message: string): never {
  throw new PlanFieldError(field, message);
}

function uniqueStrings(value: unknown, field: string, allowEmpty: boolean): string[] {
  if (!Array.isArray(value)) refuse(field, `${field} must be an array of strings`);
  if (!allowEmpty && value.length === 0) refuse(field, `${field} must name at least one entry`);
  for (const item of value) if (typeof item !== "string" || item === "") refuse(field, `${field} must hold non-empty strings only`);
  if (new Set(value).size !== value.length) refuse(field, `${field} must not repeat an entry`);
  return [...(value as string[])];
}

function booleanField(body: Record<string, unknown>, field: string, fallback: boolean): boolean {
  const value = body[field];
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") refuse(field, `${field} must be true or false`);
  return value;
}

function integerField(body: Record<string, unknown>, field: string, range: { min: number; max: number }, fallback: number): number {
  const value = body[field];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < range.min || value > range.max) {
    refuse(field, `${field} must be a whole number from ${range.min} to ${range.max}`);
  }
  return value;
}

function enumField<T extends string>(body: Record<string, unknown>, field: string, allowed: readonly T[], fallback: T): T {
  const value = body[field];
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) refuse(field, `${field} must be one of ${allowed.join(", ")}`);
  return value as T;
}

function windowField(body: Record<string, unknown>, minutesPerDay: number): WarmupWindow {
  const window = body.window === undefined ? WARMUP_PLAN_DEFAULTS.window : body.window;
  if (typeof window !== "object" || window === null || Array.isArray(window)) refuse("window", "window must be an object with start and end");
  const { start, end } = window as Record<string, unknown>;
  const startMinutes = parseWarmupTime(start);
  if (startMinutes === undefined) refuse("window.start", "window.start must be a time HH:MM");
  const endMinutes = parseWarmupTime(end);
  if (endMinutes === undefined) refuse("window.end", "window.end must be a time HH:MM");
  const needed = minutesPerDay + WARMUP_WINDOW_SLACK_MINUTES;
  if (endMinutes - startMinutes < needed) refuse("window", `window must span at least ${needed} minutes from start to end`);
  return { start: start as string, end: end as string };
}

function themesField(body: Record<string, unknown>): WarmupTheme[] {
  if (body.themes === undefined) return [...WARMUP_PLAN_DEFAULTS.themes];
  const themes = uniqueStrings(body.themes, "themes", false);
  const unknown = themes.find((theme) => !isWarmupTheme(theme));
  if (unknown !== undefined) refuse("themes", `themes holds an unknown theme ${unknown}`);
  return themes as WarmupTheme[];
}

function resolvePlan(body: unknown): WarmupPlanValidation {
  if (typeof body !== "object" || body === null || Array.isArray(body)) refuse("body", "the plan body must be a JSON object");
  const fields = body as Record<string, unknown>;
  const profileIds = uniqueStrings(fields.profileIds, "profileIds", false);
  const siteListIds = fields.siteListIds === undefined ? [] : uniqueStrings(fields.siteListIds, "siteListIds", true);
  const minutesPerDay = integerField(fields, "minutesPerDay", WARMUP_MINUTES_PER_DAY, WARMUP_PLAN_DEFAULTS.minutesPerDay);
  const display = fields.display === undefined ? WARMUP_PLAN_DEFAULTS.display : fields.display;
  if (!isLaunchDisplay(display)) refuse("display", "display must be hidden or visible");
  const settings: WarmupPlanSettings = {
    siteListIds,
    global: booleanField(fields, "global", WARMUP_PLAN_DEFAULTS.global),
    minutesPerDay,
    days: integerField(fields, "days", WARMUP_DAYS, WARMUP_PLAN_DEFAULTS.days),
    window: windowField(fields, minutesPerDay),
    startNow: booleanField(fields, "startNow", WARMUP_PLAN_DEFAULTS.startNow),
    display,
    cookieBanners: enumField(fields, "cookieBanners", WARMUP_COOKIE_BANNERS, WARMUP_PLAN_DEFAULTS.cookieBanners),
    search: booleanField(fields, "search", WARMUP_PLAN_DEFAULTS.search),
    video: booleanField(fields, "video", WARMUP_PLAN_DEFAULTS.video),
    themes: themesField(fields),
  };
  return { ok: true, profileIds, siteListIds: [...siteListIds], settings };
}

// Checks a plan body against the ranges of spec 2.3. An absent field takes
// its default. A refusal names the first bad field.
export function validateWarmupPlan(body: unknown): WarmupPlanValidation {
  try {
    return resolvePlan(body);
  } catch (error) {
    if (error instanceof PlanFieldError) return { ok: false, field: error.field, message: error.message };
    throw error;
  }
}
