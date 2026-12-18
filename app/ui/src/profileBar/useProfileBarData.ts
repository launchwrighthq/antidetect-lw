// The core state of the bar page: the bar every 500 ms and the profile list every 1000 ms for the
// tab details. A failed read keeps the last good data and names the failure until a read works.

import { useCallback, useMemo, useState } from "react";
import type { ProfileBarState } from "@antidetect/contracts";
import type { CoreClient } from "../api/client.ts";
import type { ProfileSummary } from "../api/types.ts";
import { usePoll } from "../app/usePoll.ts";

export const BAR_POLL_MS = 500;
export const PROFILES_POLL_MS = 1000;

export interface ProfileBarData {
  bar: ProfileBarState | null;
  profiles: ReadonlyMap<string, ProfileSummary>;
  allProfiles: readonly ProfileSummary[];
  readError: string | null;
  // An action answers the new bar state, so the page shows it before the next read.
  setBar(next: ProfileBarState): void;
}

export function useProfileBarData(client: CoreClient): ProfileBarData {
  const [bar, setBar] = useState<ProfileBarState | null>(null);
  const [allProfiles, setAllProfiles] = useState<ProfileSummary[]>([]);
  const [barError, setBarError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  const readBar = useCallback(() => client.getProfileBar(), [client]);
  const readProfiles = useCallback(() => client.listProfiles(), [client]);
  usePoll(readBar, BAR_POLL_MS, setBar, setBarError);
  usePoll(readProfiles, PROFILES_POLL_MS, setAllProfiles, setListError);

  const profiles = useMemo(() => new Map(allProfiles.map((profile) => [profile.id, profile])), [allProfiles]);
  return { bar, profiles, allProfiles, readError: barError ?? listError, setBar };
}
