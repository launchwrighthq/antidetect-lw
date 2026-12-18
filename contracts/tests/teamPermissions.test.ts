import { describe, expect, it } from "vitest";
import type { TeamRole, TeamSubject } from "../src/teamApi.ts";
import {
  TEAM_ACTIONS,
  type TeamAction,
  type TeamActionContext,
  canDo,
  capSubject,
  effectiveGroupLevel,
} from "../src/teamPermissions.ts";

// Group "g1" is granted to the member and the viewer; "g2" is granted to nobody.
const SUBJECTS: Record<TeamRole, TeamSubject> = {
  owner: { role: "owner", grants: {} },
  admin: { role: "admin", grants: {} },
  member: { role: "member", grants: { g1: "member" } },
  viewer: { role: "viewer", grants: { g1: "viewer" } },
};

type Row = { action: TeamAction; ctx: TeamActionContext; expected: Record<TeamRole, boolean> };

const all = { owner: true, admin: true, member: true, viewer: true };
const adminsOnly = { owner: true, admin: true, member: false, viewer: false };
const notViewer = { owner: true, admin: true, member: true, viewer: false };
const nobodyGranted = adminsOnly;

// Each row of the spec 2.5 table, in the granted group g1 and in the ungranted group g2.
const ROWS: Row[] = [
  { action: "profile.view", ctx: { groupId: "g1" }, expected: all },
  { action: "profile.view", ctx: { groupId: "g2" }, expected: nobodyGranted },
  { action: "profile.launch", ctx: { groupId: "g1" }, expected: notViewer },
  { action: "profile.launch", ctx: { groupId: "g2" }, expected: nobodyGranted },
  { action: "profile.edit", ctx: { groupId: "g1" }, expected: notViewer },
  { action: "profile.edit", ctx: { groupId: "g2" }, expected: nobodyGranted },
  { action: "profile.create", ctx: { groupId: "g1" }, expected: notViewer },
  { action: "profile.create", ctx: { groupId: "g2" }, expected: nobodyGranted },
  { action: "profile.export", ctx: { groupId: "g1" }, expected: adminsOnly },
  { action: "profile.delete", ctx: { groupId: "g1" }, expected: adminsOnly },
  { action: "profile.restore_revision", ctx: { groupId: "g1" }, expected: notViewer },
  { action: "profile.restore_revision", ctx: { groupId: "g2" }, expected: nobodyGranted },
  { action: "lock.takeover", ctx: { groupId: "g1", ownLock: true }, expected: notViewer },
  { action: "lock.takeover", ctx: { groupId: "g1", ownLock: false }, expected: adminsOnly },
  { action: "lock.take_stale", ctx: { groupId: "g1", ownLock: true }, expected: notViewer },
  { action: "lock.take_stale", ctx: { groupId: "g1", ownLock: false }, expected: adminsOnly },
  { action: "activity.read", ctx: { groupId: "g1" }, expected: all },
  { action: "activity.read", ctx: { groupId: "g2" }, expected: nobodyGranted },
  { action: "activity.read", ctx: {}, expected: adminsOnly },
  { action: "team.manage_members", ctx: { targetRole: "member" }, expected: adminsOnly },
  { action: "team.manage_members", ctx: { targetRole: "owner" }, expected: { ...adminsOnly, admin: false } },
  { action: "machine.approve", ctx: { ownMachine: true }, expected: all },
  { action: "machine.approve", ctx: { ownMachine: false }, expected: adminsOnly },
  { action: "token.create", ctx: {}, expected: all },
  { action: "team.transfer_owner", ctx: {}, expected: { owner: true, admin: false, member: false, viewer: false } },
];

describe("canDo, spec 2.5 table", () => {
  it("covers every action", () => {
    expect(new Set(ROWS.map((row) => row.action))).toEqual(new Set(TEAM_ACTIONS));
  });

  for (const row of ROWS) {
    for (const role of Object.keys(SUBJECTS) as TeamRole[]) {
      it(`${role} ${row.action} ${JSON.stringify(row.ctx)} -> ${row.expected[role]}`, () => {
        expect(canDo(SUBJECTS[role], row.action, row.ctx)).toBe(row.expected[role]);
      });
    }
  }
});

describe("effective group level", () => {
  it("never lifts a user above the team role", () => {
    const viewerWithAdminGrant: TeamSubject = { role: "viewer", grants: { g1: "admin" } };
    expect(effectiveGroupLevel(viewerWithAdminGrant, "g1")).toBe("viewer");
    expect(canDo(viewerWithAdminGrant, "profile.launch", { groupId: "g1" })).toBe(false);

    const memberWithAdminGrant: TeamSubject = { role: "member", grants: { g1: "admin" } };
    expect(effectiveGroupLevel(memberWithAdminGrant, "g1")).toBe("member");
    expect(canDo(memberWithAdminGrant, "profile.export", { groupId: "g1" })).toBe(false);
    expect(canDo(memberWithAdminGrant, "lock.takeover", { groupId: "g1", ownLock: false })).toBe(false);
  });

  it("keeps a member at viewer level in a group granted at viewer", () => {
    const member: TeamSubject = { role: "member", grants: { g1: "viewer" } };
    expect(canDo(member, "profile.view", { groupId: "g1" })).toBe(true);
    expect(canDo(member, "profile.launch", { groupId: "g1" })).toBe(false);
  });

  it("gives no group action to a member or viewer with no group id", () => {
    expect(canDo(SUBJECTS.member, "profile.view")).toBe(false);
    expect(canDo(SUBJECTS.owner, "profile.view")).toBe(true);
  });
});

describe("capSubject", () => {
  it("takes the lower role and keeps only the cap's groups", () => {
    const token = capSubject(SUBJECTS.admin, { roleCap: "member", groupIds: ["g1"] });
    expect(token.role).toBe("member");
    expect(token.grants).toEqual({ g1: "member" });
    expect(canDo(token, "profile.launch", { groupId: "g1" })).toBe(true);
    expect(canDo(token, "profile.launch", { groupId: "g2" })).toBe(false);
    expect(canDo(token, "profile.export", { groupId: "g1" })).toBe(false);
    expect(canDo(token, "team.manage_members", { targetRole: "viewer" })).toBe(false);
  });

  it("never raises a role above its creator", () => {
    const token = capSubject(SUBJECTS.member, { roleCap: "owner", groupIds: ["g1"] });
    expect(token.role).toBe("member");
    expect(canDo(token, "profile.delete", { groupId: "g1" })).toBe(false);
  });

  it("drops a group the creator cannot see", () => {
    const token = capSubject(SUBJECTS.member, { roleCap: "member", groupIds: ["g1", "g2"] });
    expect(token.grants).toEqual({ g1: "member" });
    expect(token.groupScope).toEqual(["g1"]);
    expect(canDo(token, "profile.view", { groupId: "g2" })).toBe(false);
  });

  it("keeps an admin-capped token inside its groups", () => {
    const token = capSubject(SUBJECTS.owner, { roleCap: "admin", groupIds: ["g1"] });
    expect(token.role).toBe("admin");
    expect(canDo(token, "profile.delete", { groupId: "g1" })).toBe(true);
    expect(canDo(token, "profile.delete", { groupId: "g2" })).toBe(false);
    expect(canDo(token, "activity.read", {})).toBe(false);
    expect(canDo(token, "team.transfer_owner")).toBe(false);
  });

  it("caps each grant at the capped role", () => {
    const token = capSubject(SUBJECTS.member, { roleCap: "viewer", groupIds: ["g1"] });
    expect(token.grants).toEqual({ g1: "viewer" });
    expect(canDo(token, "profile.launch", { groupId: "g1" })).toBe(false);
    expect(canDo(token, "profile.view", { groupId: "g1" })).toBe(true);
  });
});
