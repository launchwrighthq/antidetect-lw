// The locale, time zone and location rules of the editor (spec D41). The core
// applies a manual override first, then the proxy exit when regionSource is
// "proxy", then the time zone and the location of the locale. The editor shows
// one source control for both values and the effective result.

import { DEFAULT_LOCALE_ID } from "@antidetect/contracts";
import type {
  IpIntel,
  Locale,
  ProfileDetail,
  ProxyCheckResult,
  ProxyInput,
  ProxyRecord,
  ProxySource,
} from "../../api/types.ts";
import { formatGeo } from "../../app/geo.ts";
import { matchesSavedProxy } from "../../app/proxyDraft.ts";
import { canonicalTimeZone } from "../../app/timeZones.ts";
import type { EditorDraft, RegionMode } from "./types.ts";

// What the editor knows of the proxy exit: from a check in this session, or
// from the stored record while the draft still holds the saved proxy. A provider
// or script source has no manual proxy: its exit is the last lease check of the
// saved source (programmable proxy spec D1).
export interface ProxyExit {
  hasProxy: boolean;
  country: string | null;
  timezone: string | null;
  intel: IpIntel | null;
}

export function proxyExit(
  source: ProxySource,
  proxy: ProxyInput | null,
  saved: ProxyRecord | null,
  check: ProxyCheckResult | null,
): ProxyExit {
  const none = { country: null, timezone: null, intel: null };
  if (source !== "static") {
    if (saved === null || saved.source !== source) return { hasProxy: true, ...none };
    return { hasProxy: true, country: saved.lastExitCountry, timezone: null, intel: saved.lastIntel };
  }
  if (proxy === null) return { hasProxy: false, ...none };
  if (check !== null) {
    if (!check.reachable) return { hasProxy: true, ...none };
    return { hasProxy: true, country: check.country, timezone: check.timezone, intel: check.intel ?? null };
  }
  if (saved !== null && matchesSavedProxy(proxy, saved)) {
    return { hasProxy: true, country: saved.lastExitCountry, timezone: null, intel: saved.lastIntel };
  }
  return { hasProxy: true, ...none };
}

// Until the user picks a source, the region comes from the proxy exit when the
// draft has a proxy, and from the locale when it has none (leak-test-fixes D1).
export function followProxyRegion(draft: EditorDraft): EditorDraft {
  if (draft.regionPicked) return draft;
  const mode = draft.proxySource.source !== "static" || draft.proxy !== null ? "proxy" : "locale";
  if (draft.regionMode === mode && draft.options.regionSource === mode) return draft;
  return { ...draft, regionMode: mode, options: { ...draft.options, regionSource: mode } };
}

export function initialRegionMode(profile: ProfileDetail): RegionMode {
  if (profile.timezoneOverride !== null || profile.geoOverride !== null) return "manual";
  return profile.options.regionSource;
}

// The locale the browser gets: the draft pick, or for a profile that keeps the
// device's own locale (options.locale null), the effective locale of the core.
// null when that profile's bound device is gone.
export function effectiveLocaleId(draft: EditorDraft, profile: ProfileDetail | null): string | null {
  if (draft.options.locale !== null) return draft.options.locale;
  return profile === null ? DEFAULT_LOCALE_ID : profile.locale;
}

export function latitudeError(text: string): string | null {
  return coordinateError(text, 90, "latitude");
}

export function longitudeError(text: string): string | null {
  return coordinateError(text, 180, "longitude");
}

function coordinateError(text: string, limit: number, name: string): string | null {
  if (text.trim().length === 0) return null;
  const value = Number(text);
  return Number.isFinite(value) && Math.abs(value) <= limit
    ? null
    : `Use a ${name} from -${limit} to ${limit}.`;
}

// The first reason the manual values cannot be saved, or null.
export function regionProblem(draft: EditorDraft): string | null {
  if (draft.regionMode !== "manual") return null;
  if (canonicalTimeZone(draft.timezoneOverride) === null) {
    return "The manual time zone is not a known IANA name. Fix it in Identity.";
  }
  if (latitudeError(draft.geoLat) ?? longitudeError(draft.geoLon)) {
    return "The manual location is not valid. Fix it in Identity.";
  }
  if ((draft.geoLat.trim().length === 0) !== (draft.geoLon.trim().length === 0)) {
    return "The manual location needs a latitude and a longitude. Fix it in Identity.";
  }
  return null;
}

export function regionOverrides(draft: EditorDraft): {
  timezoneOverride: string | null;
  geoOverride: { lat: number; lon: number } | null;
} {
  if (draft.regionMode !== "manual") return { timezoneOverride: null, geoOverride: null };
  const empty = draft.geoLat.trim().length === 0 || draft.geoLon.trim().length === 0;
  return {
    timezoneOverride: canonicalTimeZone(draft.timezoneOverride),
    geoOverride: empty ? null : { lat: Number(draft.geoLat), lon: Number(draft.geoLon) },
  };
}

export interface EffectiveValue {
  value: string;
  source: string;
}

// The time zone and the location the browser gets, as text for the editor.
export function effectiveRegion(
  draft: EditorDraft,
  locale: Locale | null,
  exit: ProxyExit,
): { timezone: EffectiveValue; location: EffectiveValue } {
  const fromLocale = {
    timezone: { value: locale?.timezone ?? "the device's own time zone", source: "From the locale" },
    location: { value: locale ? formatGeo(locale.geo) : "the device's own location", source: "From the locale" },
  };
  const fromProxy = {
    timezone: exit.hasProxy
      ? { value: exit.timezone ?? "the proxy exit time zone", source: "From the proxy exit" }
      : { value: "none, because no proxy is set", source: "From the proxy exit" },
    location: exit.hasProxy
      ? { value: exitPlace(exit.intel) ?? "the proxy exit location", source: "From the proxy exit" }
      : { value: "none, because no proxy is set", source: "From the proxy exit" },
  };
  const base = draft.options.regionSource === "proxy" ? fromProxy : fromLocale;
  if (draft.regionMode === "locale") return fromLocale;
  if (draft.regionMode === "proxy") return fromProxy;
  const manual = regionOverrides(draft);
  return {
    timezone: manual.timezoneOverride
      ? { value: manual.timezoneOverride, source: "Manual" }
      : { value: "not valid", source: "Manual" },
    location: manual.geoOverride ? { value: formatGeo(manual.geoOverride), source: "Manual" } : base.location,
  };
}

// The time zone the profile launches with, or null when the editor does not know it, such as an
// exit with no check in this session or a TOR exit.
export function knownTimeZone(draft: EditorDraft, locale: Locale | null, exit: ProxyExit): string | null {
  if (draft.options.tor && draft.regionMode === "proxy") return null;
  return canonicalTimeZone(effectiveRegion(draft, locale, exit).timezone.value);
}

function exitPlace(intel: IpIntel | null): string | null {
  if (intel === null) return null;
  const parts = [intel.city, intel.region, intel.country].filter((part): part is string => Boolean(part));
  const place = parts.length > 0 ? parts.join(", ") : null;
  if (!intel.geo) return place;
  return place ? `${place} (${formatGeo(intel.geo)})` : formatGeo(intel.geo);
}
