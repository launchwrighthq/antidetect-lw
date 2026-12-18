// The trash lifecycle of organisation spec 2.7 (D6): live, trashed, purged. A
// move to the trash stops the session, forgets the proxy leases and sets
// deleted_at. The row, the user-data-dir, the proxy rows, the options, the tags
// and the window icon stay, so a restore gives the profile back unchanged. A
// purge is the delete of today: removeProfileData under sessions.whileIdle.

import type { BrowserProfile } from "@antidetect/profiles";
import { conflict, notFound } from "./errors.ts";
import { removeProfileData, type ProfileRemovalDeps } from "./profileRemoval.ts";
import type { SessionManager } from "./sessionManager.ts";

export interface TrashDeps extends ProfileRemovalDeps {
  sessions: Pick<SessionManager, "whileIdle" | "stop">;
}

export interface EmptyTrashResult {
  purged: number;
  failed: Array<{ id: string; message: string }>;
}

// A profile already in the trash keeps its first deleted_at, so a second
// delete does not restart the retention.
export async function moveToTrash(deps: TrashDeps, profile: BrowserProfile): Promise<BrowserProfile> {
  const id = profile.id;
  if (profile.deletedAt !== undefined) return profile;
  await deps.sessions.stop(id);
  let trashed: BrowserProfile | undefined;
  const ran = await deps.sessions.whileIdle(id, async () => {
    await deps.proxyLeases.forget(id, true);
    await deps.proxyRuleRecords.forgetLeases(id);
    trashed = await deps.profiles.setDeletedAt(id, new Date().toISOString());
  });
  if (!ran || !trashed) {
    throw conflict(`profile ${id} is launching or being deleted; try again when it is idle`);
  }
  return trashed;
}

export async function restoreFromTrash(deps: Pick<TrashDeps, "profiles">, id: string): Promise<BrowserProfile> {
  const profile = await deps.profiles.get(id);
  if (!profile) throw notFound(`no profile ${id}`);
  if (profile.deletedAt === undefined) throw conflict(`profile ${id} is not in the trash`, { code: "not_in_trash" });
  return deps.profiles.setDeletedAt(id, null);
}

// Purges one profile when isDue still holds for its current row. Returns false
// when the profile is gone, no longer due, or held by a session or a launch.
export async function purgeProfile(
  deps: TrashDeps,
  id: string,
  isDue: (profile: BrowserProfile) => boolean = () => true,
): Promise<boolean> {
  let purged = false;
  await deps.sessions.whileIdle(id, async () => {
    const profile = await deps.profiles.get(id);
    if (!profile || !isDue(profile)) return;
    await removeProfileData(deps, profile);
    purged = true;
  });
  return purged;
}

export async function emptyTrash(deps: TrashDeps): Promise<EmptyTrashResult> {
  const result: EmptyTrashResult = { purged: 0, failed: [] };
  for (const profile of await deps.profiles.list({ trashed: true })) {
    try {
      if (await purgeProfile(deps, profile.id, (current) => current.deletedAt !== undefined)) result.purged += 1;
      else result.failed.push({ id: profile.id, message: "the profile is busy or no longer in the trash" });
    } catch (error) {
      result.failed.push({ id: profile.id, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}
