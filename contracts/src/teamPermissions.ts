// The role table of team-sharing spec 2.5 (D4), with the defaults of Q2 (a
// member does not export) and Q6 (a viewer does not launch). The server and the
// core both call canDo, so the UI greys out what the server refuses.
//
// A member or viewer acts in a group at min(team role, grant): a grant never
// lifts. Owner and admin act in every group, unless groupScope narrows them.

import type { GroupLevel, TeamRole, TeamSubject, TokenCap } from "./teamApi.ts";

export const TEAM_ACTIONS = [
  "profile.view",
  "profile.launch",
  "profile.edit",
  "profile.create",
  "profile.export",
  "profile.delete",
  "profile.restore_revision",
  "lock.takeover",
  "lock.take_stale",
  "activity.read",
  "team.manage_members",
  "machine.approve",
  "token.create",
  "team.transfer_owner",
] as const;
export type TeamAction = (typeof TEAM_ACTIONS)[number];

// ownLock: the lock is held by the acting user. ownMachine: the machine belongs
// to the acting user. targetRole: the current role of the user being managed.
export interface TeamActionContext {
  groupId?: string;
  ownLock?: boolean;
  ownMachine?: boolean;
  targetRole?: TeamRole;
}

// A subject from capSubject carries groupScope: the only groups it may act in,
// whatever its role. A plain user subject has none.
export interface ScopedTeamSubject extends TeamSubject {
  groupScope?: string[];
}

const ROLE_RANK: Record<TeamRole, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };
const LEVEL_RANK: Record<GroupLevel, number> = { viewer: 0, member: 1, admin: 2 };
const LEVEL_BY_RANK: GroupLevel[] = ["viewer", "member", "admin"];

function roleLevelRank(role: TeamRole): number {
  return Math.min(ROLE_RANK[role], LEVEL_RANK.admin);
}

function coversAllGroups(role: TeamRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function minRole(a: TeamRole, b: TeamRole): TeamRole {
  return ROLE_RANK[a] <= ROLE_RANK[b] ? a : b;
}

// The level of the subject in one group, or null when it may not see the group.
export function effectiveGroupLevel(subject: ScopedTeamSubject, groupId: string | undefined): GroupLevel | null {
  if (subject.groupScope !== undefined && (groupId === undefined || !subject.groupScope.includes(groupId))) return null;
  if (coversAllGroups(subject.role)) return LEVEL_BY_RANK[roleLevelRank(subject.role)]!;
  if (groupId === undefined) return null;
  const grant = subject.grants[groupId];
  if (grant === undefined) return null;
  return LEVEL_BY_RANK[Math.min(LEVEL_RANK[grant], roleLevelRank(subject.role))]!;
}

function atLeast(level: GroupLevel | null, floor: GroupLevel): boolean {
  return level !== null && LEVEL_RANK[level] >= LEVEL_RANK[floor];
}

function isAdminRole(subject: ScopedTeamSubject): boolean {
  return coversAllGroups(subject.role);
}

export function canDo(subject: ScopedTeamSubject, action: TeamAction, ctx: TeamActionContext = {}): boolean {
  const level = effectiveGroupLevel(subject, ctx.groupId);
  switch (action) {
    case "profile.view":
    case "activity.read":
      return level !== null;
    case "profile.launch":
    case "profile.edit":
    case "profile.create":
    case "profile.restore_revision":
      return atLeast(level, "member");
    case "profile.export":
    case "profile.delete":
      return level !== null && isAdminRole(subject);
    case "lock.takeover":
    case "lock.take_stale":
      return atLeast(level, "member") && (isAdminRole(subject) || ctx.ownLock === true);
    case "team.manage_members":
      if (subject.role === "owner") return true;
      return subject.role === "admin" && ctx.targetRole !== "owner";
    case "machine.approve":
      return isAdminRole(subject) || ctx.ownMachine === true;
    case "token.create":
      return true;
    case "team.transfer_owner":
      return subject.role === "owner";
  }
}

// The subject an agent token acts as (spec 2.4 step 5): the lower of the two
// roles, and only the cap's groups, each at no more than the capped role.
export function capSubject(subject: ScopedTeamSubject, cap: TokenCap): ScopedTeamSubject {
  const role = minRole(subject.role, cap.roleCap);
  const scope = cap.groupIds.filter((id) => effectiveGroupLevel(subject, id) !== null);
  const grants: Record<string, GroupLevel> = {};
  for (const groupId of scope) {
    const level = effectiveGroupLevel(subject, groupId)!;
    grants[groupId] = LEVEL_BY_RANK[Math.min(LEVEL_RANK[level], roleLevelRank(role))]!;
  }
  return { role, grants, groupScope: scope };
}
