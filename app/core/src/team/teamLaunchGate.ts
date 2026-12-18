// The run lock on every launch path (team-sharing spec 2.7, 2.10, 2.12). The
// session manager calls beforeLaunch for the UI, /launch, /show, MCP, bulk,
// warm-up and synchronizer launches alike, so no path skips the lock. A local
// profile passes through. A stop uploads the folder and then releases the lock;
// a self-stop keeps the data as upload_pending.

import { canDo, TEAM_TAKEOVER_WAIT_SECONDS, type LaunchDisplay, type StopReason } from "@antidetect/contracts";
import type { ProfileStore } from "@antidetect/profiles";
import { HttpError } from "../errors.ts";
import type { RunLock } from "./runLock.ts";
import type { LaunchRestoreReport, RestoreResult } from "./teamArchive.ts";
import { isCheckedOutHere } from "./teamCheckout.ts";
import { isUnreachable, teamErrorOf, type TeamProfileClient } from "./teamProfileClient.ts";
import type { TeamProfileStore } from "./teamProfileStore.ts";
import { offlineError, teamCode, type TeamActivity, type TeamIdentity, type TeamSync } from "./teamSync.ts";

export interface LaunchInfo {
  pid: number;
  socketPath: string | null;
  display: LaunchDisplay;
}

export interface LaunchGate {
  beforeLaunch(profileId: string): Promise<void>;
  afterLaunch(profileId: string, info: LaunchInfo): void;
  launchFailed(profileId: string): Promise<void>;
  afterStop(profileId: string, reason: StopReason): void;
}

export interface TeamLaunchGateDeps {
  store: TeamProfileStore;
  client: Pick<TeamProfileClient, "takeover">;
  runLock: RunLock;
  identity: TeamIdentity;
  activity: TeamActivity;
  profiles: ProfileStore;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

export function createTeamLaunchGate(deps: TeamLaunchGateDeps, sync: TeamSync) {
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const log = deps.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  // What a launch downloaded, for its profile.launched event: the revision and
  // the saved passwords the restore left behind (spec 2.8, D12).
  const downloaded = new Map<string, ({ rev: number } & RestoreResult) | null>();
  // The download of the last launch, until the launch answer reads it.
  const reports = new Map<string, LaunchRestoreReport>();
  // The profile name of a launch in flight, read before the launch, because
  // afterLaunch writes its event in a synchronous transaction (R304).
  const launchNames = new Map<string, string | null>();

  async function nameOf(profileId: string): Promise<string | null> {
    return (await deps.profiles.get(profileId))?.name ?? null;
  }

  function lockedElsewhere(profileId: string, error: unknown): HttpError {
    const { fields } = teamErrorOf(error);
    return teamCode(409, "locked_elsewhere", `profile ${profileId} runs on another machine`, {
      machineName: fields.machineName ?? null,
      userName: fields.userName ?? null,
      since: fields.since ?? null,
    });
  }

  async function acquire(profileId: string): Promise<void> {
    if (deps.runLock.held(profileId)) return;
    try {
      const lock = await deps.runLock.acquire(profileId, "run");
      deps.store.update(profileId, { fence: lock.fence, lockKind: "run" });
      sync.cacheLock(profileId, lock);
    } catch (error) {
      if (teamErrorOf(error).code === "locked_elsewhere") throw lockedElsewhere(profileId, error);
      if (isUnreachable(error)) throw offlineError(profileId);
      throw error;
    }
  }

  async function beforeLaunch(profileId: string): Promise<void> {
    const row = deps.store.get(profileId);
    if (!row) return;
    launchNames.set(profileId, await nameOf(profileId));
    if (isCheckedOutHere(row, now())) {
      downloaded.set(profileId, null);
      return;
    }
    if (!deps.identity.isOnline()) throw offlineError(profileId);
    const subject = deps.identity.subject();
    if (!subject || !canDo(subject, "profile.launch", { groupId: row.teamGroupId })) {
      throw new HttpError(403, `your role cannot launch profile ${profileId}`, { code: "forbidden_role", fields: { action: "profile.launch", role: subject?.role ?? null } });
    }
    if (row.syncState === "conflict") throw teamCode(409, "sync_conflict", `profile ${profileId} has a sync conflict; resolve it first`);
    if (row.syncState === "waiting_key") throw teamCode(409, "waiting_key", `this machine has no key of the group of profile ${profileId} yet`);
    await sync.idle(profileId);
    await acquire(profileId);
    try {
      await bringUpToDate(profileId);
    } catch (error) {
      await sync.releaseLock(profileId);
      throw error;
    }
  }

  async function bringUpToDate(profileId: string): Promise<void> {
    let row = deps.store.require(profileId);
    if (row.syncState === "upload_pending") {
      await sync.upload(profileId, { release: false });
      row = deps.store.require(profileId);
      if (row.syncState === "conflict") throw teamCode(409, "sync_conflict", `profile ${profileId} has a sync conflict; resolve it first`);
      if (row.syncState === "upload_pending") throw offlineError(profileId);
    }
    const head = await sync.serverHead(profileId);
    if (head > row.localRev) {
      const report = await sync.download(profileId, head);
      downloaded.set(profileId, { rev: head, ...report });
    } else {
      downloaded.set(profileId, null);
    }
  }

  function afterLaunch(profileId: string, info: LaunchInfo): void {
    const row = deps.store.get(profileId);
    if (!row) return;
    deps.store.transaction(() => {
      deps.store.putSession({ profileId, pid: info.pid, socketPath: info.socketPath, corePid: process.pid, startedAt: new Date(now()).toISOString() });
      deps.activity.recordInTx({
        action: "profile.launched",
        profileId,
        groupId: row.teamGroupId,
        profileName: launchNames.get(profileId) ?? null,
        detail: {
          display: info.display,
          revisionDownloaded: downloaded.get(profileId)?.rev ?? null,
          passwordsLeftBehind: downloaded.get(profileId)?.passwordsLeftBehind ?? null,
          cookiesQueued: downloaded.get(profileId)?.cookiesQueued ?? null,
        },
      });
    });
    const report = downloaded.get(profileId);
    if (report) reports.set(profileId, { revision: report.rev, passwordsLeftBehind: report.passwordsLeftBehind, cookiesQueued: report.cookiesQueued });
    downloaded.delete(profileId);
    launchNames.delete(profileId);
  }

  // The restore of the launch that just ran, read once by the launch answer.
  function takeLaunchReport(profileId: string): LaunchRestoreReport | null {
    const report = reports.get(profileId) ?? null;
    reports.delete(profileId);
    return report;
  }

  async function launchFailed(profileId: string): Promise<void> {
    downloaded.delete(profileId);
    launchNames.delete(profileId);
    const row = deps.store.get(profileId);
    if (!row || row.lockKind !== "run") return;
    await sync.releaseLock(profileId);
  }

  function afterStop(profileId: string, reason: StopReason): void {
    const row = deps.store.get(profileId);
    if (!row) return;
    deps.store.removeSession(profileId);
    if (row.lockKind === "checkout") {
      void record(profileId, row.teamGroupId, reason, null);
      return;
    }
    deps.runLock.drop(profileId);
    if (reason === "self_stop") {
      deps.store.update(profileId, { syncState: "upload_pending", uploadPendingSince: new Date(now()).toISOString() });
      void record(profileId, row.teamGroupId, reason, null);
      return;
    }
    void sync
      .upload(profileId, { release: true })
      .then((outcome) => record(profileId, row.teamGroupId, reason, outcome))
      .catch((error: unknown) => log(`team profile ${profileId}: the upload after stop failed: ${String(error)}`));
  }

  async function record(profileId: string, groupId: string, reason: StopReason, outcome: { rev: number; sizeBytes: number } | null): Promise<void> {
    deps.activity.record({
      action: "profile.stopped",
      profileId,
      groupId,
      profileName: await nameOf(profileId),
      detail: { reason, revisionUploaded: outcome?.rev ?? null, sizeBytes: outcome?.sizeBytes ?? null },
    });
  }

  // Asks the holder to stop and upload, or takes a stale lock with force.
  async function takeover(profileId: string, force: boolean): Promise<void> {
    const row = deps.store.require(profileId);
    if (!deps.identity.isOnline()) throw offlineError(profileId);
    const subject = deps.identity.subject();
    const holder = deps.store.cachedState(profileId)?.lock ?? null;
    const ownLock = holder !== null && holder.userId === deps.identity.user()?.id;
    const action = force ? "lock.take_stale" : "lock.takeover";
    if (!subject || !canDo(subject, action, { groupId: row.teamGroupId, ownLock })) {
      throw new HttpError(403, `your role cannot take over profile ${profileId}`, { code: "forbidden_role", fields: { action, role: subject?.role ?? null } });
    }
    const lock = await deps.client.takeover(profileId, force);
    if (force && lock) {
      deps.runLock.adopt(profileId, lock);
      deps.store.update(profileId, { fence: lock.fence, lockKind: "run" });
      sync.cacheLock(profileId, lock);
    }
    deps.activity.record({
      action: force ? "lock.taken_stale" : "lock.takeover_requested",
      profileId,
      groupId: row.teamGroupId,
      profileName: await nameOf(profileId),
      detail: { previousMachine: holder?.machineName ?? null, previousUser: holder?.userName ?? null },
    });
  }

  // Runs launch until the holder released, 180 s at most.
  async function launchAfterRelease<T>(launch: () => Promise<T>): Promise<T> {
    const deadline = now() + TEAM_TAKEOVER_WAIT_SECONDS * 1000;
    for (;;) {
      try {
        return await launch();
      } catch (error) {
        if (teamErrorOf(error).code !== "locked_elsewhere" || now() >= deadline) throw error;
        await sleep(2000);
      }
    }
  }

  const gate: LaunchGate = { beforeLaunch, afterLaunch, launchFailed, afterStop };
  return { gate, takeover, launchAfterRelease, takeLaunchReport };
}

export type TeamLaunchGate = ReturnType<typeof createTeamLaunchGate>;
