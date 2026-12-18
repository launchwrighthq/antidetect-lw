// The role checks of the UI (team-sharing spec 2.5). The UI calls the shared canDo of the
// contract, so it greys out each action the core and the server refuse.

import { canDo, type GroupLevel, type ScopedTeamSubject, type TeamAction, type TeamActionContext } from "@antidetect/contracts";
import type { TeamRole, TeamStatusView } from "../../api/types.ts";

const ROLE_LEVEL: Record<TeamRole, GroupLevel> = { owner: "admin", admin: "admin", member: "member", viewer: "viewer" };

// The subject of the signed-in user. Without grants from the core, a member or viewer acts at
// its team role in the group of the profile it sees: the core lists only granted groups.
export function teamSubject(status: TeamStatusView, groupId?: string): ScopedTeamSubject | null {
  if (status.role === null) return null;
  const grants: Record<string, GroupLevel> = { ...(status.grants ?? {}) };
  if (status.grants === undefined && groupId !== undefined) grants[groupId] = ROLE_LEVEL[status.role];
  return { role: status.role, grants };
}

export function canTeam(status: TeamStatusView, action: TeamAction, ctx: TeamActionContext = {}): boolean {
  const subject = teamSubject(status, ctx.groupId);
  return subject !== null && canDo(subject, action, ctx);
}

export function isTeamAdmin(status: TeamStatusView): boolean {
  return status.role === "owner" || status.role === "admin";
}

// The lock or the machine belongs to the signed-in user. The core names a user by e-mail.
export function isOwnUser(status: TeamStatusView, userName: string | null, userId?: string): boolean {
  if (status.user === null) return false;
  if (userId !== undefined) return userId === status.user.id;
  return userName !== null && userName === status.user.email;
}
