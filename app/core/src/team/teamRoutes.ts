// The local /api/team routes (team-sharing spec 2.3). Each admin route runs
// the core check of the 2.5 table first and answers 403 forbidden_role, then
// passes through to the server, which checks the same table again. The routes
// record the account events of spec 2.11 through the activity log.

import {
  isGroupLevel,
  isTeamRole,
  type GroupGrant,
  type TeamActionContext,
  type TeamAction,
  type TeamRole,
} from "@antidetect/contracts";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { HttpError, badRequest, conflict } from "../errors.ts";
import type { ActivityDetailValue, ActivityLog, LocalActivityEvent } from "./activityLog.ts";
import type { TeamAccount } from "./teamAccount.ts";
import type { TeamAdmin } from "./teamAdmin.ts";
import { assertTeamCan, systemActor, type TeamActor } from "./teamAuth.ts";

export interface TeamRouteDeps {
  account: TeamAccount;
  admin: TeamAdmin;
  activity: Pick<ActivityLog, "record">;
}

type Detail = Record<string, ActivityDetailValue>;

export function registerTeamRoutes(app: FastifyInstance, deps: TeamRouteDeps): void {
  const { account, admin, activity } = deps;

  function record(actor: TeamActor, action: LocalActivityEvent["action"], detail: Detail): void {
    activity.record({ action, actor, detail });
  }

  // The actor right after a sign-in: the hook ran before the user existed.
  function signedInActor(request: FastifyRequest): TeamActor {
    return { ...systemActor(account), via: request.teamActor?.via ?? "local-api" };
  }

  // The server writes auth.signed_in and member.joined in the transaction of
  // the session, so the core records only the enrollment (spec 2.11).
  function recordEnrollment(request: FastifyRequest): void {
    const machine = account.status().machine;
    record(signedInActor(request), "machine.enrolled", { machineId: machine?.id ?? null, machineName: machine?.name ?? null });
  }

  function allowed(request: FastifyRequest, action: TeamAction, ctx: TeamActionContext = {}): TeamActor {
    const actor = signedIn(request);
    assertTeamCan(actor, action, ctx);
    return actor;
  }

  // The role check runs before the member read, then again with the target's role.
  async function manageMember(request: FastifyRequest, userId: string): Promise<{ actor: TeamActor; oldRole: TeamRole }> {
    allowed(request, "team.manage_members");
    const member = (await admin.listMembers()).find((entry) => entry.id === userId);
    if (!member) throw new HttpError(404, `team user ${userId} not found`, { code: "not_found" });
    return { actor: allowed(request, "team.manage_members", { targetRole: member.role }), oldRole: member.role };
  }

  // A member sees only their own machines, so a machine missing from the list
  // is not theirs: the role check refuses it before the 404.
  async function machineAction(request: FastifyRequest, machineId: string): Promise<{ actor: TeamActor; name: string }> {
    const actor = signedIn(request);
    const machine = (await admin.listMachines()).find((entry) => entry.id === machineId);
    assertTeamCan(actor, "machine.approve", { ownMachine: machine !== undefined && machine.userId === actor.userId });
    if (!machine) throw new HttpError(404, `team machine ${machineId} not found`, { code: "not_found" });
    return { actor, name: machine.name };
  }

  app.get("/api/team", () => account.status());

  app.post("/api/team/connect", (request) => account.connect(text(body(request), "serverUrl")));

  app.post("/api/team/setup", async (request) => {
    const input = body(request);
    const { recoveryCode } = await account.setup({
      serverUrl: text(input, "serverUrl"),
      setupToken: text(input, "setupToken"),
      email: text(input, "email"),
      password: text(input, "password"),
      machineName: text(input, "machineName"),
    });
    recordEnrollment(request);
    return { recoveryCode, status: account.status() };
  });

  app.post("/api/team/join", async (request) => {
    const input = body(request);
    const status = await account.join({
      serverUrl: text(input, "serverUrl"),
      inviteCode: text(input, "inviteCode"),
      email: text(input, "email"),
      password: text(input, "password"),
      machineName: text(input, "machineName"),
    });
    recordEnrollment(request);
    return status;
  });

  app.post("/api/team/sign-in", async (request) => {
    const input = body(request);
    const status = await account.signIn({
      email: text(input, "email"),
      password: text(input, "password"),
      machineName: text(input, "machineName"),
    });
    recordEnrollment(request);
    return status;
  });

  app.post("/api/team/sign-out", () => account.signOut());

  app.post("/api/team/recover", async (request) => {
    const { groups } = await account.recover(text(body(request), "recoveryCode"));
    return { groups, status: account.status() };
  });

  app.get("/api/team/members", (request) => {
    signedIn(request);
    return admin.listMembers();
  });

  app.patch("/api/team/members/:id", async (request) => {
    const userId = param(request);
    const input = body(request);
    const role = input.role === undefined ? undefined : teamRole(input.role);
    if (input.disabled !== undefined && typeof input.disabled !== "boolean") throw badRequest("disabled must be true or false");
    const { actor, oldRole } = await manageMember(request, userId);
    if (role === "owner") assertTeamCan(actor, "team.transfer_owner");
    const member = await admin.updateMember(userId, { role, disabled: input.disabled as boolean | undefined });
    if (role !== undefined && role !== oldRole) record(actor, "member.role_changed", { targetUserId: userId, oldRole, newRole: role });
    return member;
  });

  app.delete("/api/team/members/:id", async (request, reply) => {
    const userId = param(request);
    const { actor, oldRole } = await manageMember(request, userId);
    await admin.removeMember(userId);
    record(actor, "member.removed", { targetUserId: userId, oldRole });
    reply.code(204).send();
  });

  app.put("/api/team/members/:id/grants", async (request) => {
    const userId = param(request);
    const grants = grantList(body(request).grants);
    const { actor } = await manageMember(request, userId);
    const member = await admin.setGrants(userId, grants);
    record(actor, "group.grant_changed", {
      targetUserId: userId,
      grants: grants.map((grant) => `${grant.groupId}:${grant.level}`),
    });
    return member;
  });

  app.post("/api/team/invites", async (request) => {
    const role = teamRole(body(request).role);
    const actor = allowed(request, "team.manage_members", { targetRole: role });
    const invite = await admin.createInvite(role);
    record(actor, "member.invited", { role });
    return invite;
  });

  app.get("/api/team/groups", (request) => {
    signedIn(request);
    return admin.listGroups();
  });

  app.post("/api/team/groups", (request) => {
    const name = text(body(request), "name");
    allowed(request, "team.manage_members");
    return admin.createGroup(name);
  });

  app.get("/api/team/machines", (request) => {
    signedIn(request);
    return admin.listMachines();
  });

  app.post("/api/team/machines/:id/approve", async (request) => {
    const machineId = param(request);
    const { actor, name } = await machineAction(request, machineId);
    const machine = await admin.approveMachine(machineId);
    record(actor, "machine.approved", { machineId, machineName: name });
    return machine;
  });

  app.post("/api/team/machines/:id/revoke", async (request) => {
    const machineId = param(request);
    const { actor, name } = await machineAction(request, machineId);
    const machine = await admin.revokeMachine(machineId);
    record(actor, "machine.revoked", { machineId, machineName: name });
    return machine;
  });

  app.get("/api/team/tokens", (request) => {
    signedIn(request);
    return admin.listTokens();
  });

  app.post("/api/team/tokens", async (request) => {
    const input = body(request);
    const name = text(input, "name");
    const roleCap = teamRole(input.roleCap);
    const groupIds = stringList(input.groupIds, "groupIds");
    const expiresInDays = input.expiresInDays;
    if (typeof expiresInDays !== "number" || !Number.isInteger(expiresInDays) || expiresInDays < 1) {
      throw badRequest("expiresInDays must be a whole number of days, 1 or more");
    }
    const actor = allowed(request, "token.create");
    const created = await admin.createToken({ name, roleCap, groupIds, expiresInDays });
    record(actor, "token.created", { tokenId: created.record.id, tokenName: created.record.name });
    return created;
  });

  app.delete("/api/team/tokens/:id", async (request, reply) => {
    const tokenId = param(request);
    const actor = allowed(request, "token.create");
    const token = (await admin.listTokens()).find((entry) => entry.id === tokenId);
    if (!token) throw new HttpError(404, `agent token ${tokenId} not found`, { code: "not_found" });
    await admin.revokeToken(tokenId);
    record(actor, "token.revoked", { tokenId, tokenName: token.name });
    reply.code(204).send();
  });
}

function signedIn(request: FastifyRequest): TeamActor {
  const actor = request.teamActor;
  if (!actor) throw conflict("this core is in no team; connect to a team server first", { code: "team_offline" });
  if (!actor.subject || !actor.userId) throw new HttpError(401, "not signed in to the team", { code: "unauthorized" });
  return actor;
}

function body(request: FastifyRequest): Record<string, unknown> {
  const value = request.body;
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw badRequest("the request body must be a JSON object");
  return value as Record<string, unknown>;
}

function param(request: FastifyRequest): string {
  return (request.params as { id: string }).id;
}

function text(input: Record<string, unknown>, field: string): string {
  const value = input[field];
  if (typeof value !== "string" || value.trim() === "") throw badRequest(`${field} is required`);
  return value;
}

function teamRole(value: unknown): TeamRole {
  if (!isTeamRole(value)) throw badRequest(`role ${JSON.stringify(value)} is not owner, admin, member or viewer`);
  return value;
}

function stringList(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) throw badRequest(`${field} must be a list of ids`);
  return value as string[];
}

function grantList(value: unknown): GroupGrant[] {
  if (!Array.isArray(value)) throw badRequest("grants must be a list of { groupId, level }");
  return value.map((entry: unknown) => {
    const grant = entry as { groupId?: unknown; level?: unknown };
    if (typeof grant?.groupId !== "string" || !isGroupLevel(grant.level)) {
      throw badRequest("each grant is { groupId, level } with level admin, member or viewer");
    }
    return { groupId: grant.groupId, level: grant.level };
  });
}
