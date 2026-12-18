// The revision list of a team profile and the restore of an older revision
// (team-sharing spec 2.9). A restore takes the run lock, restores that revision
// into the profile folder and commits it as a new head; the old head stays in
// the list.

import { canDo, type RevisionView } from "@antidetect/contracts";
import type { ProfileStore } from "@antidetect/profiles";
import { HttpError } from "../errors.ts";
import type { RunLock } from "./runLock.ts";
import type { TeamProfileClient } from "./teamProfileClient.ts";
import type { TeamProfileStore } from "./teamProfileStore.ts";
import { offlineError, teamCode, type TeamActivity, type TeamIdentity, type TeamSync } from "./teamSync.ts";

export interface TeamRevisionsDeps {
  store: TeamProfileStore;
  client: Pick<TeamProfileClient, "listRevisions">;
  runLock: RunLock;
  identity: TeamIdentity;
  activity: TeamActivity;
  profiles: ProfileStore;
  isRunning(profileId: string): boolean;
}

export function createTeamRevisions(deps: TeamRevisionsDeps, sync: TeamSync) {
  async function list(profileId: string): Promise<RevisionView[]> {
    const row = deps.store.require(profileId);
    if (!deps.identity.isOnline()) throw offlineError(profileId);
    const revisions = await deps.client.listRevisions(profileId);
    const head = Math.max(0, ...revisions.map((item) => item.rev));
    return revisions.map((item) => ({
      rev: item.rev,
      parentRev: item.parentRev,
      sizeBytes: item.sizeBytes,
      machineName: item.machineName,
      userEmail: item.userEmail,
      createdAt: item.createdAt,
      isHead: item.rev === head,
      isLocal: item.rev === row.localRev,
    }));
  }

  async function restore(profileId: string, rev: number): Promise<{ headRev: number | null }> {
    const row = deps.store.require(profileId);
    if (!deps.identity.isOnline()) throw offlineError(profileId);
    const subject = deps.identity.subject();
    if (!subject || !canDo(subject, "profile.restore_revision", { groupId: row.teamGroupId })) {
      throw new HttpError(403, `your role cannot restore a revision of profile ${profileId}`, { code: "forbidden_role" });
    }
    if (deps.isRunning(profileId)) throw teamCode(409, "stop_first", `profile ${profileId} is running; stop it first`);
    if (row.syncState === "conflict") throw teamCode(409, "sync_conflict", `profile ${profileId} has a sync conflict; resolve it first`);
    const revisions = await deps.client.listRevisions(profileId);
    if (!revisions.some((item) => item.rev === rev)) throw new HttpError(404, `profile ${profileId} has no revision ${rev}`);
    const head = Math.max(...revisions.map((item) => item.rev));
    const lock = await deps.runLock.acquire(profileId, "run");
    deps.store.update(profileId, { fence: lock.fence, lockKind: "run" });
    try {
      await sync.download(profileId, rev);
    } catch (error) {
      await sync.releaseLock(profileId);
      throw error;
    }
    deps.store.update(profileId, { localRev: head });
    const outcome = await sync.upload(profileId, { release: true });
    const profile = await deps.profiles.get(profileId);
    deps.activity.record({
      action: "profile.restored",
      profileId,
      groupId: row.teamGroupId,
      profileName: profile?.name ?? null,
      detail: { revision: rev, newHead: outcome?.rev ?? null },
    });
    return { headRev: outcome?.rev ?? null };
  }

  return { list, restore };
}

export type TeamRevisions = ReturnType<typeof createTeamRevisions>;
