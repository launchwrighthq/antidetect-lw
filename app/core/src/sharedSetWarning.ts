// The shared-set warning (profile-extensions spec 2.12, D11, R16). The
// sites-visible set of a profile holds each extension of its launch set that a
// site can observe, by the profile's Hide extensions option. When 5 or more
// profiles share one identical set of 2 or more extensions, each such set warns.
// Both thresholds are fixed in v1 (Q2).

import { siteVisible } from "./extensionManifest.ts";

export const SHARED_SET_MIN_PROFILES = 5;
export const SHARED_SET_MIN_EXTENSIONS = 2;

export interface SharedSetWarning {
  extensionIds: string[];
  profileIds: string[];
  count: number;
}

export interface SharedSetProfile {
  profileId: string;
  hideExtensions: boolean;
  launchSet: readonly string[];
}

export interface SharedSetEntry {
  contentScriptMatches: string[];
  hasWebAccessibleResources: boolean;
}

export function sitesVisibleSet(
  profile: SharedSetProfile,
  entries: ReadonlyMap<string, SharedSetEntry>,
): string[] {
  return profile.launchSet.filter((id) => {
    const entry = entries.get(id);
    return entry !== undefined && siteVisible(entry, profile.hideExtensions);
  });
}

export function sharedSetWarnings(
  profiles: readonly SharedSetProfile[],
  entries: ReadonlyMap<string, SharedSetEntry>,
): SharedSetWarning[] {
  const bySet = new Map<string, { extensionIds: string[]; profileIds: string[] }>();
  for (const profile of profiles) {
    const visible = sitesVisibleSet(profile, entries).sort();
    if (visible.length < SHARED_SET_MIN_EXTENSIONS) continue;
    const key = visible.join(",");
    const group = bySet.get(key) ?? { extensionIds: visible, profileIds: [] };
    group.profileIds.push(profile.profileId);
    bySet.set(key, group);
  }
  return [...bySet.values()]
    .filter((group) => group.profileIds.length >= SHARED_SET_MIN_PROFILES)
    .map((group) => ({ ...group, profileIds: group.profileIds.sort(), count: group.profileIds.length }))
    .sort((a, b) => b.count - a.count || a.extensionIds.join(",").localeCompare(b.extensionIds.join(",")));
}
