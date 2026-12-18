// Offline checkout of a team profile (team-sharing spec 2.12, Q9). A checkout
// takes a lock of kind checkout for 1 to 7 days and downloads the head first.
// While it lasts, the profile launches on this machine with no server call and
// no heartbeat. Check-in uploads and releases. An admin cancel ends the lock on
// the server, so the holder's later upload is refused as a conflict.

import { canDo, TEAM_CHECKOUT_MAX_DAYS } from "@antidetect/contracts";
import { HttpError } from "../errors.ts";
import type { RunLock } from "./runLock.ts";
import type { TeamProfileClient } from "./teamProfileClient.ts";
import type { TeamProfileRow, TeamProfileStore } from "./teamProfileStore.ts";
import { offlineError, teamCode, type TeamIdentity, type TeamSync } from "./teamSync.ts";

export interface TeamCheckoutDeps {
  store: TeamProfileStore;
  client: Pick<TeamProfileClient, "cancelCheckout">;
  runLock: RunLock;
  identity: TeamIdentity;
  isRunning(profileId: string): boolean;
  now?: () => number;
}

export function isCheckedOutHere(row: TeamProfileRow, now: number): boolean {
  return row.lockKind === "checkout" && row.checkoutUntil !== null && Date.parse(row.checkoutUntil) > now;
}

export function createTeamCheckout(deps: TeamCheckoutDeps, sync: TeamSync) {
  const now = deps.now ?? (() => Date.now());

  function requireRole(row: TeamProfileRow, admin: boolean): void {
    const subject = deps.identity.subject();
    const allowed = subject && (admin ? canDo(subject, "lock.takeover", { groupId: row.teamGroupId }) : canDo(subject, "profile.launch", { groupId: row.teamGroupId }));
    if (!allowed) throw new HttpError(403, `your role cannot do this on profile ${row.profileId}`, { code: "forbidden_role" });
  }

  async function checkout(profileId: string, days: unknown): Promise<TeamProfileRow> {
    if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > TEAM_CHECKOUT_MAX_DAYS) {
      throw new HttpError(422, `a checkout lasts 1 to ${TEAM_CHECKOUT_MAX_DAYS} whole days, not ${String(days)}`, { code: "checkout_too_long" });
    }
    const current = deps.store.require(profileId);
    if (!deps.identity.isOnline()) throw offlineError(profileId);
    requireRole(current, false);
    if (deps.isRunning(profileId)) throw teamCode(409, "stop_first", `profile ${profileId} is running; stop it before the checkout`);
    // A new fence would turn an upload in flight, such as a check-in, into a conflict.
    await sync.idle(profileId);
    const row = deps.store.require(profileId);
    if (row.syncState === "conflict") throw teamCode(409, "sync_conflict", `profile ${profileId} has a sync conflict; resolve it first`);
    const lock = await deps.runLock.acquire(profileId, "checkout", days);
    deps.store.update(profileId, { fence: lock.fence, lockKind: "checkout", checkoutUntil: lock.expiresAt });
    sync.cacheLock(profileId, lock);
    try {
      const head = await sync.serverHead(profileId);
      if (head > row.localRev) await sync.download(profileId, head);
    } catch (error) {
      await sync.releaseLock(profileId);
      throw error;
    }
    return deps.store.require(profileId);
  }

  async function checkin(profileId: string): Promise<TeamProfileRow> {
    const row = deps.store.require(profileId);
    if (row.lockKind !== "checkout") throw new HttpError(409, `profile ${profileId} is not checked out to this machine`, { code: "not_checked_out" });
    if (!deps.identity.isOnline()) throw offlineError(profileId);
    if (deps.isRunning(profileId)) throw teamCode(409, "stop_first", `profile ${profileId} is running; stop it before the check-in`);
    await sync.upload(profileId, { release: true });
    return deps.store.require(profileId);
  }

  async function cancel(profileId: string): Promise<void> {
    const row = deps.store.require(profileId);
    if (!deps.identity.isOnline()) throw offlineError(profileId);
    requireRole(row, true);
    await deps.client.cancelCheckout(profileId);
  }

  return { checkout, checkin, cancel, isCheckedOutHere: (row: TeamProfileRow) => isCheckedOutHere(row, now()) };
}

export type TeamCheckout = ReturnType<typeof createTeamCheckout>;
