// The local /api/team routes of team-sharing spec 2.3 and 2.5: the core role
// check answers 403 forbidden_role before any server call, the agent token
// secret shows once, and each account action records its activity event.

import Fastify, { type FastifyInstance } from "fastify";
import { describe, expect, it } from "vitest";
import { HttpError } from "../../src/errors.ts";
import type { LocalActivityEvent } from "../../src/team/activityLog.ts";
import { createAgentTokens } from "../../src/team/agentTokens.ts";
import { createTeamAdmin } from "../../src/team/teamAdmin.ts";
import { createTeamAuthHook } from "../../src/team/teamAuth.ts";
import { registerTeamRoutes } from "../../src/team/teamRoutes.ts";
import { createFakeTeamServer, createTestCore, SETUP_TOKEN, type FakeTeamServer, type TestCore } from "./fakeTeamServer.ts";

interface RoutedCore {
  core: TestCore;
  app: FastifyInstance;
  events: LocalActivityEvent[];
}

function routedCore(server: FakeTeamServer): RoutedCore {
  const core = createTestCore(server);
  const events: LocalActivityEvent[] = [];
  const app = Fastify({ logger: false });
  app.addHook("onRequest", createTeamAuthHook({ account: core.account, tokens: createAgentTokens({ http: core.http }) }));
  app.setErrorHandler((error, _request, reply) => {
    if (!(error instanceof HttpError)) throw error;
    reply.code(error.statusCode).send({ ...error.fields, message: error.message, code: error.code });
  });
  registerTeamRoutes(app, { account: core.account, admin: createTeamAdmin(core), activity: { record: (event) => void events.push(event) } });
  return { core, app, events };
}

async function setupOwner(server: FakeTeamServer): Promise<RoutedCore & { recoveryCode: string }> {
  const owner = routedCore(server);
  const answer = await owner.app.inject({
    method: "POST",
    url: "/api/team/setup",
    payload: { serverUrl: server.url, setupToken: SETUP_TOKEN, email: "owner@example.com", password: "owner pw", machineName: "laptop" },
  });
  expect(answer.statusCode).toBe(200);
  return { ...owner, recoveryCode: answer.json().recoveryCode };
}

async function joinAs(server: FakeTeamServer, owner: RoutedCore, role: string, email: string): Promise<RoutedCore> {
  const invite = await owner.app.inject({ method: "POST", url: "/api/team/invites", payload: { role } });
  expect(invite.statusCode).toBe(200);
  const joined = routedCore(server);
  const answer = await joined.app.inject({
    method: "POST",
    url: "/api/team/join",
    payload: { serverUrl: server.url, inviteCode: invite.json().code, email, password: "pw", machineName: email },
  });
  expect(answer.statusCode).toBe(200);
  return joined;
}

const actions = (core: RoutedCore) => core.events.map((event) => event.action);

describe("team routes", () => {
  it("shows off, then the owner online after setup", async () => {
    const server = createFakeTeamServer();
    const fresh = routedCore(server);
    expect((await fresh.app.inject({ method: "GET", url: "/api/team" })).json()).toMatchObject({ state: "off" });
    const owner = await setupOwner(server);
    expect(owner.recoveryCode).toHaveLength(26);
    const status = (await owner.app.inject({ method: "GET", url: "/api/team" })).json();
    expect(status).toMatchObject({ state: "online", role: "owner", user: { email: "owner@example.com" }, machine: { name: "laptop", approved: true } });
    expect(actions(owner)).toEqual(["machine.enrolled"]);
  });

  it("refuses a viewer's invite with 403 forbidden_role before a server call", async () => {
    const server = createFakeTeamServer();
    const owner = await setupOwner(server);
    const viewer = await joinAs(server, owner, "viewer", "v@example.com");
    expect(actions(viewer)).toEqual(["machine.enrolled"]);
    const before = server.calls.length;
    const answer = await viewer.app.inject({ method: "POST", url: "/api/team/invites", payload: { role: "member" } });
    expect(answer.statusCode).toBe(403);
    expect(answer.json()).toMatchObject({ code: "forbidden_role", action: "team.manage_members", role: "viewer" });
    expect(server.calls.length).toBe(before);
  });

  it("records invites, role changes, grants and removals; an admin cannot change the owner", async () => {
    const server = createFakeTeamServer();
    const owner = await setupOwner(server);
    const member = await joinAs(server, owner, "member", "m@example.com");
    const memberId = member.core.account.userId()!;
    const groupId = server.state.groups[0]!.id;

    const promoted = await owner.app.inject({ method: "PATCH", url: `/api/team/members/${memberId}`, payload: { role: "admin" } });
    expect(promoted.json()).toMatchObject({ role: "admin" });
    const granted = await owner.app.inject({ method: "PUT", url: `/api/team/members/${memberId}/grants`, payload: { grants: [{ groupId, level: "member" }] } });
    expect(granted.statusCode).toBe(200);
    await member.core.account.refresh();
    const ownerId = owner.core.account.userId()!;
    const demote = await member.app.inject({ method: "PATCH", url: `/api/team/members/${ownerId}`, payload: { role: "viewer" } });
    expect(demote.statusCode).toBe(403);
    const removed = await owner.app.inject({ method: "DELETE", url: `/api/team/members/${memberId}` });
    expect(removed.statusCode).toBe(204);

    expect(actions(owner)).toEqual([
      "machine.enrolled",
      "member.invited",
      "member.role_changed",
      "group.grant_changed",
      "member.removed",
    ]);
    const roleChange = owner.events.find((event) => event.action === "member.role_changed")!;
    expect(roleChange.detail).toEqual({ targetUserId: memberId, oldRole: "member", newRole: "admin" });
    expect(roleChange.actor).toMatchObject({ userId: ownerId, via: "local-api" });
  });

  it("approves a pending machine with the fingerprint it shows, and revokes it", async () => {
    const server = createFakeTeamServer();
    const owner = await setupOwner(server);
    const member = await joinAs(server, owner, "member", "m@example.com");
    const pending = member.core.account.status().machine!;
    const listed = (await owner.app.inject({ method: "GET", url: "/api/team/machines" })).json() as Array<{ id: string; fingerprint: string }>;
    expect(listed.find((machine) => machine.id === pending.id)?.fingerprint).toBe(pending.fingerprint);

    const other = await joinAs(server, owner, "member", "o@example.com");
    const foreign = await other.app.inject({ method: "POST", url: `/api/team/machines/${pending.id}/approve` });
    expect(foreign.statusCode).toBe(403);

    const approved = await owner.app.inject({ method: "POST", url: `/api/team/machines/${pending.id}/approve` });
    expect(approved.statusCode).toBe(200);
    const revoked = await owner.app.inject({ method: "POST", url: `/api/team/machines/${pending.id}/revoke` });
    expect(revoked.json().revokedAt).not.toBeNull();
    expect(actions(owner).slice(-2)).toEqual(["machine.approved", "machine.revoked"]);
  });

  it("shows a token secret once, lists it without the secret, and revokes it", async () => {
    const server = createFakeTeamServer();
    const owner = await setupOwner(server);
    const created = await owner.app.inject({
      method: "POST",
      url: "/api/team/tokens",
      payload: { name: "worker-desktop", roleCap: "member", groupIds: [], expiresInDays: 30 },
    });
    expect(created.statusCode).toBe(200);
    const { token, record } = created.json();
    expect(token).toMatch(/^avp_/);
    const listed = (await owner.app.inject({ method: "GET", url: "/api/team/tokens" })).body;
    expect(listed).toContain("worker-desktop");
    expect(listed).not.toContain(token.split("_")[2]);
    const revoked = await owner.app.inject({ method: "DELETE", url: `/api/team/tokens/${record.id}` });
    expect(revoked.statusCode).toBe(204);
    expect(owner.events.slice(-2).map((event) => [event.action, event.detail.tokenName])).toEqual([
      ["token.created", "worker-desktop"],
      ["token.revoked", "worker-desktop"],
    ]);
  });

  it("creates a group whose name only the core reads", async () => {
    const server = createFakeTeamServer();
    const owner = await setupOwner(server);
    const created = await owner.app.inject({ method: "POST", url: "/api/team/groups", payload: { name: "Client C" } });
    expect(created.json()).toMatchObject({ name: "Client C", hasKey: true, keyVersion: 1 });
    const groups = (await owner.app.inject({ method: "GET", url: "/api/team/groups" })).json() as Array<{ name: string }>;
    expect(groups.map((group) => group.name).sort()).toEqual(["Client C", "Default"]);
    expect(JSON.stringify(server.state.groups)).not.toContain("Client C");
  });

  it("answers 400 to a bad body, 409 with no team, and signs out", async () => {
    const server = createFakeTeamServer();
    const fresh = routedCore(server);
    expect((await fresh.app.inject({ method: "GET", url: "/api/team/members" })).statusCode).toBe(409);
    const owner = await setupOwner(server);
    expect((await owner.app.inject({ method: "POST", url: "/api/team/invites", payload: { role: "boss" } })).statusCode).toBe(400);
    expect((await owner.app.inject({ method: "POST", url: "/api/team/connect", payload: {} })).statusCode).toBe(400);
    const out = await owner.app.inject({ method: "POST", url: "/api/team/sign-out" });
    expect(out.json()).toMatchObject({ state: "signed_out" });
    expect((await owner.app.inject({ method: "GET", url: "/api/team/members" })).statusCode).toBe(401);
  });

  it("recovers the keys through the route", async () => {
    const server = createFakeTeamServer();
    const owner = await setupOwner(server);
    const rebuilt = routedCore(server);
    await rebuilt.app.inject({ method: "POST", url: "/api/team/connect", payload: { serverUrl: server.url } });
    await rebuilt.app.inject({ method: "POST", url: "/api/team/sign-in", payload: { email: "owner@example.com", password: "owner pw", machineName: "new" } });
    const wrong = await rebuilt.app.inject({ method: "POST", url: "/api/team/recover", payload: { recoveryCode: "ZZZZZZZZZZZZZZZZZZZZZZZZZZ" } });
    expect(wrong.statusCode).toBe(422);
    const answer = await rebuilt.app.inject({ method: "POST", url: "/api/team/recover", payload: { recoveryCode: owner.recoveryCode } });
    expect(answer.json()).toMatchObject({ groups: 1, status: { state: "online" } });
  });
});
