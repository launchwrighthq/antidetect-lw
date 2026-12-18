// ProfileSummary.team of a team profile (team-sharing spec 2.3): the run lock as
// the last server answer shows it, and the sync state of this machine. A local
// profile has no team row, so its view is null.

import type { LockState, ProfileTeamView, SyncState, TeamProfileState } from "@antidetect/contracts";
import { isCheckedOutHere } from "./teamCheckout.ts";
import type { TeamProfileRow } from "./teamProfileStore.ts";
import type { TeamIdentity, TeamKeys } from "./teamSync.ts";

export interface TeamViewInputs {
  row: TeamProfileRow | null;
  state: TeamProfileState | null;
  identity: TeamIdentity;
  keys: Pick<TeamKeys, "groupName">;
  // Byte progress of the archive transfer in flight, from 0 to 1, or null.
  progress: number | null;
  now: number;
}

function lockOf(inputs: TeamViewInputs): ProfileTeamView["lock"] {
  const row = inputs.row!;
  const machine = inputs.identity.machine();
  if (isCheckedOutHere(row, inputs.now)) {
    return { state: "mine", kind: "checkout", machineName: machine?.name ?? null, userName: inputs.identity.user()?.email ?? null, since: null, until: row.checkoutUntil };
  }
  const lock = inputs.state?.lock ?? null;
  if (!lock) return { state: "free", kind: null, machineName: null, userName: null, since: null, until: null };
  let state: LockState;
  if (lock.stale) state = "stale";
  else if (lock.stopRequested) state = "stopping";
  else if (machine !== null && lock.machineId === machine.id) state = "mine";
  else state = "other";
  return {
    state,
    kind: lock.kind,
    machineName: lock.machineName,
    userName: lock.userName,
    since: lock.acquiredAt,
    until: lock.kind === "checkout" ? lock.expiresAt : null,
  };
}

function syncOf(inputs: TeamViewInputs): SyncState {
  const row = inputs.row!;
  // These states hold local work or a block that outlasts the server loss (R205).
  if (row.syncState === "conflict" || row.syncState === "waiting_key" || row.syncState === "upload_pending") return row.syncState;
  if (!inputs.identity.isOnline() && !isCheckedOutHere(row, inputs.now)) return "offline";
  if (row.localRev === 0 && !["uploading", "upload_pending", "downloading"].includes(row.syncState)) return "not_on_machine";
  return row.syncState;
}

export function teamProfileView(inputs: TeamViewInputs): ProfileTeamView | null {
  const row = inputs.row;
  if (!row) return null;
  const state = syncOf(inputs);
  return {
    groupId: row.teamGroupId,
    groupName: inputs.keys.groupName(row.teamGroupId),
    lock: lockOf(inputs),
    sync: {
      state,
      localRev: row.localRev,
      headRev: Math.max(inputs.state?.headRev ?? 0, row.localRev),
      progress: state === "uploading" || state === "downloading" ? inputs.progress : null,
    },
    conflict: row.conflict,
  };
}
