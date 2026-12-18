// Sync conflicts of team profiles (team-sharing spec 2.9, D11). An upload that
// the server refuses with stale_parent or stale_fence sets the profile to
// conflict and keeps its folder. Keep server moves the folder to
// <dataRoot>/conflicts/<id>-<rev> and restores the head; keep mine uploads the
// folder as a new head on top of it. A moved folder goes after 30 days.

import { readdir, rename, rm, stat, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { canDo, TEAM_CONFLICT_KEEP_DAYS, type ConflictSide, type ConflictView, type RevisionInfo } from "@antidetect/contracts";
import type { ProfileStore } from "@antidetect/profiles";
import { conflict, HttpError } from "../errors.ts";
import type { RunLock } from "./runLock.ts";
import type { TeamProfileClient } from "./teamProfileClient.ts";
import type { TeamProfileStore } from "./teamProfileStore.ts";
import { offlineError, teamCode, type TeamActivity, type TeamIdentity, type TeamSync } from "./teamSync.ts";

export type KeepSide = "server" | "mine";

export interface TeamConflictsDeps {
  store: TeamProfileStore;
  client: Pick<TeamProfileClient, "listRevisions">;
  runLock: RunLock;
  identity: TeamIdentity;
  activity: TeamActivity;
  profiles: ProfileStore;
  isRunning(profileId: string): boolean;
  dataRoot: string;
  now?: () => number;
}

export function createTeamConflicts(deps: TeamConflictsDeps, sync: () => TeamSync) {
  const now = deps.now ?? (() => Date.now());
  const conflictsDir = join(deps.dataRoot, "conflicts");

  function side(revision: RevisionInfo | undefined): ConflictSide {
    return {
      machineName: revision?.machineName ?? "unknown",
      userName: revision?.userEmail ?? "unknown",
      at: revision?.createdAt ?? new Date(now()).toISOString(),
      sizeBytes: revision?.sizeBytes ?? 0,
    };
  }

  async function headRevision(profileId: string): Promise<RevisionInfo | undefined> {
    const revisions = await deps.client.listRevisions(profileId);
    return revisions.reduce<RevisionInfo | undefined>((best, item) => (best && best.rev >= item.rev ? best : item), undefined);
  }

  async function mark(profileId: string, cause: unknown): Promise<void> {
    const row = deps.store.require(profileId);
    const head = await headRevision(profileId).catch((error: unknown) => {
      process.stderr.write(`team profile ${profileId}: the revision list for the conflict failed: ${String(error)}\n`);
      return undefined;
    });
    const machine = deps.identity.machine();
    const profile = await deps.profiles.get(profileId);
    const view: ConflictView = {
      mine: {
        machineName: machine?.name ?? "this machine",
        userName: deps.identity.user()?.email ?? "unknown",
        at: new Date(now()).toISOString(),
        sizeBytes: profile ? await folderBytes(profile.userDataDir) : 0,
      },
      server: side(head),
    };
    deps.store.transaction(() => {
      deps.store.update(profileId, { syncState: "conflict", conflict: view });
      deps.activity.recordInTx({
        action: "sync.conflict",
        profileId,
        groupId: row.teamGroupId,
        profileName: profile?.name ?? null,
        detail: { cause: cause instanceof Error ? cause.message : String(cause), serverRev: head?.rev ?? null },
      });
    });
  }

  async function resolve(profileId: string, keep: KeepSide): Promise<void> {
    const row = deps.store.require(profileId);
    if (row.syncState !== "conflict") throw conflict(`profile ${profileId} has no sync conflict`, { code: "no_conflict" });
    if (!deps.identity.isOnline()) throw offlineError(profileId);
    const subject = deps.identity.subject();
    if (!subject || !canDo(subject, "profile.launch", { groupId: row.teamGroupId })) {
      throw new HttpError(403, `your role cannot resolve the conflict of profile ${profileId}`, { code: "forbidden_role" });
    }
    if (deps.isRunning(profileId)) throw teamCode(409, "stop_first", `profile ${profileId} is running; stop it first`);
    const head = await headRevision(profileId);
    const headRev = head?.rev ?? 0;
    if (headRev < row.highestHeadRev) {
      throw new HttpError(502, `the server offers head revision ${headRev} below ${row.highestHeadRev} that this core saw`, { code: "rollback_refused" });
    }
    if (keep === "server") await keepServer(profileId, row.localRev, headRev);
    else await keepMine(profileId, headRev);
    const profile = await deps.profiles.get(profileId);
    deps.activity.record({ action: "sync.resolved", profileId, groupId: row.teamGroupId, profileName: profile?.name ?? null, detail: { kept: keep } });
  }

  async function keepServer(profileId: string, localRev: number, headRev: number): Promise<void> {
    const profile = await deps.profiles.get(profileId);
    if (!profile) throw new HttpError(404, `no profile ${profileId}`);
    await mkdir(conflictsDir, { recursive: true });
    await rename(profile.userDataDir, join(conflictsDir, `${profileId}-${localRev}`)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    deps.store.update(profileId, { syncState: "not_on_machine", conflict: null, uploadPendingSince: null, localRev: 0 });
    if (headRev > 0) await sync().download(profileId, headRev);
  }

  async function keepMine(profileId: string, headRev: number): Promise<void> {
    const lock = await deps.runLock.acquire(profileId, "run");
    deps.store.update(profileId, { fence: lock.fence, lockKind: "run", localRev: headRev, conflict: null, syncState: "upload_pending" });
    const outcome = await sync().upload(profileId, { release: true });
    if (!outcome) {
      const after = deps.store.require(profileId);
      if (after.syncState === "conflict") throw teamCode(409, "sync_conflict", `profile ${profileId} conflicted again; resolve it again`);
    }
  }

  async function sweep(): Promise<number> {
    let names: string[];
    try {
      names = await readdir(conflictsDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
      throw error;
    }
    const cutoff = now() - TEAM_CONFLICT_KEEP_DAYS * 86_400_000;
    let removed = 0;
    for (const name of names) {
      const path = join(conflictsDir, name);
      if ((await stat(path)).mtimeMs < cutoff) {
        await rm(path, { recursive: true, force: true });
        removed += 1;
      }
    }
    return removed;
  }

  return { mark, resolve, sweep, conflictsDir };
}

// The bytes of every file under dir. The server side gives its archive size, so
// the two sizes differ by the compression of the archive.
async function folderBytes(dir: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(dir, { recursive: true, withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  let total = 0;
  for (const entry of entries) {
    if (entry.isFile()) total += (await stat(join(entry.parentPath, entry.name))).size;
  }
  return total;
}

export type TeamConflicts = ReturnType<typeof createTeamConflicts>;
