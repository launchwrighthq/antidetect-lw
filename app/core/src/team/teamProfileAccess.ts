// The online and role checks of an action on a team profile (team-sharing
// spec 2.5, 2.10, D13). The core checks the role table before the server does,
// so a refusal comes at once and names the action and the role.

import { canDo, type TeamAction } from "@antidetect/contracts";
import { HttpError } from "../errors.ts";
import type { TeamProfileRow, TeamProfileStore } from "./teamProfileStore.ts";
import { offlineError, type TeamIdentity, type TeamRecord, type TeamSync } from "./teamSync.ts";

export interface TeamProfileAccess {
  store: Pick<TeamProfileStore, "get">;
  identity: Pick<TeamIdentity, "isOnline" | "subject">;
}

// The team row of profile id after the checks of action; null for a local profile.
export function teamRowFor(
  team: TeamProfileAccess | undefined,
  id: string,
  action: TeamAction,
  need: { online: boolean } = { online: true },
): TeamProfileRow | null {
  const row = team?.store.get(id) ?? null;
  if (!team || !row) return null;
  if (need.online && !team.identity.isOnline()) throw offlineError(id);
  const subject = team.identity.subject();
  if (!subject || !canDo(subject, action, { groupId: row.teamGroupId })) {
    throw new HttpError(403, `your team role cannot do ${action} on profile ${id}`, {
      code: "forbidden_role",
      fields: { action, role: subject?.role ?? null },
    });
  }
  return row;
}

export interface TeamEditAccess extends TeamProfileAccess {
  sync: Pick<TeamSync, "buildRecord" | "pushEdit">;
}

// Runs write, a change to a tag or status that profiles share, as an edit of
// each team profile in holderIds: the edit checks of every holder run before
// the write, and each holder's record goes to the server after it.
export async function asTeamEdits<T>(
  team: TeamEditAccess | undefined,
  holderIds: string[],
  field: string,
  write: () => Promise<T>,
): Promise<T> {
  const teamIds = holderIds.filter((id) => teamRowFor(team, id, "profile.edit") !== null);
  const before = new Map<string, TeamRecord>();
  for (const id of teamIds) before.set(id, await team!.sync.buildRecord(id));
  const result = await write();
  for (const [id, record] of before) await team!.sync.pushEdit(id, record, [field]);
  return result;
}
