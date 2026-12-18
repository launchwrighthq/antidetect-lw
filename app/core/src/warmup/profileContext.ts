// What the warm-up gates and the session runner read about one profile: the
// effective locale and its country, the time zone of the daily window, the
// touch flag and the proxy kind (profile-warmup spec 2.3, 2.8).

import { localeById, type DeviceConfig } from "@antidetect/contracts";
import type { BrowserProfile, ProfileStore } from "@antidetect/profiles";
import type { DeviceDb } from "../deviceDb.ts";
import { HttpError, notFound } from "../errors.ts";
import { deviceConfigForPreset } from "../hardwarePresets.ts";
import { effectiveLocaleId } from "../localeConfig.ts";
import type { ProfileOptionsStore } from "../profileOptionsStore.ts";
import type { ProxyLeaseService } from "../proxyLeases.ts";
import type { ProxyStore } from "../proxyStore.ts";

export type WarmupProxyKind = "none" | "static" | "provider" | "script";

export interface WarmupProfileContext {
  profile: BrowserProfile;
  localeId: string | null;
  localeCountry: string | null;
  // The primary language subtag of the locale, for example "de".
  language: string;
  timeZone: string;
  touch: boolean;
  proxy: { kind: WarmupProxyKind; tor: boolean; storedLeaseCountry: string | null };
}

export interface ProfileContextDeps {
  profiles: Pick<ProfileStore, "get">;
  profileOptions: Pick<ProfileOptionsStore, "get">;
  deviceDb: Pick<DeviceDb, "getRow">;
  proxyStore: Pick<ProxyStore, "record">;
  proxyLeases: Pick<ProxyLeaseService, "lease">;
}

const FALLBACK_LANGUAGE = "en";
const FALLBACK_TIME_ZONE = "UTC";

// The stored lease country of a provider or script proxy, or null with no lease.
export function storedLeaseCountry(deps: Pick<ProfileContextDeps, "proxyLeases">, profileId: string): string | null {
  try {
    return deps.proxyLeases.lease(profileId).country;
  } catch (error) {
    if (error instanceof HttpError && error.statusCode === 404) return null;
    throw error;
  }
}

function proxyKind(deps: ProfileContextDeps, proxyId: string | undefined): WarmupProxyKind {
  if (!proxyId) return "none";
  return deps.proxyStore.record(proxyId)?.source ?? "none";
}

export async function readProfileContext(deps: ProfileContextDeps, profileId: string): Promise<WarmupProfileContext> {
  const profile = await deps.profiles.get(profileId);
  if (!profile) throw notFound(`no profile ${profileId}`);
  // Only the locale, region and TOR fields are read: the robot needs no automation option (D1).
  const { locale, tor, hardwarePresetId } = deps.profileOptions.get(profileId);
  const preset = hardwarePresetId ? deviceConfigForPreset(hardwarePresetId) : null;
  const config: DeviceConfig | null = preset ?? deps.deviceDb.getRow(profile.deviceProfileId)?.config ?? null;
  // The locale a launch uses, as CoreApi launchLocale reads it.
  const localeId = effectiveLocaleId({ locale }, config);
  const entry = localeId === null ? null : localeById(localeId);
  const kind = proxyKind(deps, profile.proxyId);
  return {
    profile,
    localeId,
    localeCountry: entry?.country ?? null,
    language: (entry?.languages[0] ?? localeId ?? FALLBACK_LANGUAGE).split("-")[0] ?? FALLBACK_LANGUAGE,
    // Spec D41 order without a proxy exit, which no check has read at schedule time.
    timeZone: profile.timezoneOverride || entry?.timezone || config?.timezone || FALLBACK_TIME_ZONE,
    touch: config?.navigator.userAgentData.mobile ?? false,
    proxy: {
      kind,
      tor,
      storedLeaseCountry: kind === "provider" || kind === "script" ? storedLeaseCountry(deps, profileId) : null,
    },
  };
}
