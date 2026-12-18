// The editable state of the warm-up dialog and its plan body (warm-up spec 2.11, 2.14). The
// number fields keep their text, so a half-typed value reaches validateWarmupPlan and the
// dialog shows its refusal under the field.

import type { LaunchDisplay, WarmupCookieBanners, WarmupPlanRequest, WarmupTheme } from "../api/types.ts";
import { WARMUP_PLAN_DEFAULTS } from "../api/types.ts";

export interface WarmupDraft {
  // One user list of the profiles' country, or null for the built-in list only.
  siteListId: string | null;
  global: boolean;
  themes: WarmupTheme[];
  minutesPerDay: string;
  days: string;
  windowStart: string;
  windowEnd: string;
  startNow: boolean;
  search: boolean;
  video: boolean;
  cookieBanners: WarmupCookieBanners;
  display: LaunchDisplay;
}

export function defaultWarmupDraft(): WarmupDraft {
  return {
    siteListId: null,
    global: WARMUP_PLAN_DEFAULTS.global,
    themes: [...WARMUP_PLAN_DEFAULTS.themes],
    minutesPerDay: String(WARMUP_PLAN_DEFAULTS.minutesPerDay),
    days: String(WARMUP_PLAN_DEFAULTS.days),
    windowStart: WARMUP_PLAN_DEFAULTS.window.start,
    windowEnd: WARMUP_PLAN_DEFAULTS.window.end,
    startNow: WARMUP_PLAN_DEFAULTS.startNow,
    search: WARMUP_PLAN_DEFAULTS.search,
    video: WARMUP_PLAN_DEFAULTS.video,
    cookieBanners: WARMUP_PLAN_DEFAULTS.cookieBanners,
    display: WARMUP_PLAN_DEFAULTS.display,
  };
}

// An empty or non-numeric text gives NaN, which validateWarmupPlan refuses by field name.
function wholeNumber(text: string): number {
  return text.trim() === "" ? Number.NaN : Number(text);
}

export function draftToRequest(profileIds: string[], draft: WarmupDraft): WarmupPlanRequest {
  return {
    profileIds: [...profileIds],
    siteListIds: draft.siteListId === null ? [] : [draft.siteListId],
    global: draft.global,
    themes: [...draft.themes],
    minutesPerDay: wholeNumber(draft.minutesPerDay),
    days: wholeNumber(draft.days),
    window: { start: draft.windowStart, end: draft.windowEnd },
    startNow: draft.startNow,
    display: draft.display,
    cookieBanners: draft.cookieBanners,
    search: draft.search,
    video: draft.video,
  };
}

export function toggleTheme(themes: WarmupTheme[], theme: WarmupTheme): WarmupTheme[] {
  return themes.includes(theme) ? themes.filter((entry) => entry !== theme) : [...themes, theme];
}

// "5 sessions of about 20 min per profile, between 09:00 and 22:00 in each profile's time zone."
export function draftSummary(draft: WarmupDraft, profileCount: number): string {
  const days = wholeNumber(draft.days);
  const sessions = `${days} ${days === 1 ? "session" : "sessions"}`;
  const zone = profileCount === 1 ? "the profile's time zone" : "each profile's time zone";
  const first = draft.startNow ? " The first session starts now." : "";
  return `${sessions} of about ${draft.minutesPerDay} min per profile, between ${draft.windowStart} and ${draft.windowEnd} in ${zone}.${first}`;
}
