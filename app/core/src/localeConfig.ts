// Apply the profile locale and the region to a launch device config (spec D41).
// The locale sets the Intl locale, navigator.languages and the first day of the
// week. The time zone and the location follow a fixed precedence: the manual
// override, then the proxy exit when the region source is "proxy", then the
// locale, then the device config's own value.

import { localeById, type DeviceConfig, type GeolocationConfig, type ProfileOptions } from "@antidetect/contracts";
import { badRequest, unprocessable } from "./errors.ts";

// navigator.geolocation accuracy in meters: a typed coordinate is exact, a
// capital or an IP location is a city-level guess.
export const MANUAL_GEO_ACCURACY_M = 10;
export const DERIVED_GEO_ACCURACY_M = 20;

export interface LatLon {
  lat: number;
  lon: number;
}

// What the pre-launch proxy check read about the exit. Null when no check ran
// or the proxy was unreachable.
export interface ExitRegion {
  timezone: string | null;
  geo: LatLon | null;
}

export interface RegionInputs {
  options: Pick<ProfileOptions, "locale" | "regionSource">;
  timezoneOverride?: string;
  geoOverride?: LatLon;
  exit: ExitRegion | null;
}

export function applyLocaleAndRegion(config: DeviceConfig, inputs: RegionInputs): DeviceConfig {
  const { options } = inputs;
  const locale = options.locale === null ? null : localeById(options.locale);
  if (options.locale !== null && locale === null) {
    throw unprocessable(`the profile locale ${options.locale} is not in the locale list; pick another locale in the editor`);
  }
  const fromProxy = options.regionSource === "proxy" ? inputs.exit : null;
  // A profile with no locale keeps the launch behavior from before D41: the
  // proxy exit time zone applies when the check read one.
  const legacyExit = locale === null ? inputs.exit : null;

  const timezone =
    inputs.timezoneOverride ||
    fromProxy?.timezone ||
    locale?.timezone ||
    legacyExit?.timezone ||
    config.timezone;

  let geolocation: GeolocationConfig | undefined = config.geolocation;
  const derived = fromProxy?.geo ?? locale?.geo ?? null;
  if (inputs.geoOverride) geolocation = toGeolocation(inputs.geoOverride, MANUAL_GEO_ACCURACY_M);
  else if (derived) geolocation = toGeolocation(derived, DERIVED_GEO_ACCURACY_M);

  const next: DeviceConfig = { ...config, timezone };
  if (geolocation) next.geolocation = geolocation;
  if (locale) {
    next.locale = locale.id;
    next.firstDayOfWeek = locale.firstDayOfWeek;
    next.navigator = { ...config.navigator, languages: [...locale.languages] };
  }
  return next;
}

// The locale a launch uses: the profile locale, or the device config's own when
// the profile sets none.
export function effectiveLocaleId(options: Pick<ProfileOptions, "locale">, config: DeviceConfig | null): string | null {
  return options.locale ?? config?.locale ?? null;
}

// Refuse a saved options set whose locale or region source the app cannot apply.
export function assertValidRegionOptions(options: Pick<ProfileOptions, "locale" | "regionSource">): void {
  if (options.locale !== null && localeById(options.locale) === null) {
    throw badRequest(`unknown locale "${options.locale}"; use an id from the locale list, such as en-GB`);
  }
  if (options.regionSource !== "locale" && options.regionSource !== "proxy") {
    throw badRequest(`unknown region source "${String(options.regionSource)}"; use "locale" or "proxy"`);
  }
}

function toGeolocation(point: LatLon, accuracy: number): GeolocationConfig {
  return { latitude: point.lat, longitude: point.lon, accuracy };
}
