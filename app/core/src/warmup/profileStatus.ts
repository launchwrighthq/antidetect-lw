// The profile status moves of warm-up (profile-warmup spec D11, 2.12, Q2). A
// status the user set stays. After profile-organisation moves statuses to
// profiles.status_id, update({status}) takes the seeded id, so the same ids hold.

import type { ProfileStore } from "@antidetect/profiles";

type StatusStore = Pick<ProfileStore, "get" | "update">;

async function move(profiles: StatusStore, profileId: string, from: string, to: "warming" | "active"): Promise<boolean> {
  const profile = await profiles.get(profileId);
  if (profile?.status !== from) return false;
  await profiles.update(profileId, { status: to });
  return true;
}

// The first session of a profile starts: new becomes warming.
export function onFirstSessionStart(profiles: StatusStore, profileId: string): Promise<boolean> {
  return move(profiles, profileId, "new", "warming");
}

// The last session of a profile ends with done: warming becomes active.
export function onLastSessionDone(profiles: StatusStore, profileId: string): Promise<boolean> {
  return move(profiles, profileId, "warming", "active");
}
