// Who acts on a core request (team-sharing spec 2.4, R112, R113): an agent
// token acts at most at its cap, no token off loopback gets 401, loopback with
// no token acts as the signed-in user, and a core with no team acts as today.

import Fastify, { type FastifyInstance } from "fastify";
import { describe, expect, it } from "vitest";
import { HttpError } from "../../src/errors.ts";
import { createAgentTokens } from "../../src/team/agentTokens.ts";
import { createTeamAdmin } from "../../src/team/teamAdmin.ts";
import { assertTeamCan, createMcpAuthorize, createTeamAuthHook, systemActor } from "../../src/team/teamAuth.ts";
import { createFakeTeamServer, createTestCore, ownerCore, type TestCore } from "./fakeTeamServer.ts";

function probeApp(core: TestCore): FastifyInstance {
  const app = Fastify({ logger: false });
  app.addHook("onRequest", createTeamAuthHook({ account: core.account, tokens: createAgentTokens({ http: core.http }) }));
  app.setErrorHandler((error, _request, reply) => {
    if (!(error instanceof HttpError)) throw error;
    reply.code(error.statusCode).send({ ...error.fields, message: error.message, code: error.code });
  });
  app.post("/probe/launch/:groupId", (request) => {
    assertTeamCan(request.teamActor, "profile.launch", { groupId: (request.params as { groupId: string }).groupId });
    return { actor: request.teamActor };
  });
  return app;
}

async function teamSetup() {
  const server = createFakeTeamServer();
  const owner = await ownerCore(server);
  const admin = createTeamAdmin(owner);
  const groupA = server.state.groups[0]!.id;
  const groupB = (await admin.createGroup("Group B")).id;
  const viewer = await admin.createToken({ name: "viewer-bot", roleCap: "viewer", groupIds: [groupA], expiresInDays: 30 });
  const member = await admin.createToken({ name: "worker-desktop", roleCap: "member", groupIds: [groupA], expiresInDays: 30 });
  return { server, owner, groupA, groupB, viewer, member, app: probeApp(owner) };
}

describe("team auth hook (R112)", () => {
  it("caps a viewer token below a launch", async () => {
    const { app, groupA, viewer } = await teamSetup();
    const answer = await app.inject({ method: "POST", url: `/probe/launch/${groupA}`, headers: { authorization: `Bearer ${viewer.token}` } });
    expect(answer.statusCode).toBe(403);
    expect(answer.json()).toMatchObject({ code: "forbidden_role", action: "profile.launch", role: "viewer" });
  });

  it("lets a member token launch in its groups only, logged as the token", async () => {
    const { app, owner, groupA, groupB, member } = await teamSetup();
    const allowed = await app.inject({
      method: "POST",
      url: `/probe/launch/${groupA}`,
      headers: { authorization: `Bearer ${member.token}` },
      remoteAddress: "203.0.113.5",
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json().actor).toMatchObject({
      userId: owner.account.userId(),
      tokenId: member.record.id,
      tokenName: "worker-desktop",
      via: "agent-token",
      subject: { role: "member", groupScope: [groupA] },
    });
    const refused = await app.inject({ method: "POST", url: `/probe/launch/${groupB}`, headers: { authorization: `Bearer ${member.token}` } });
    expect(refused.statusCode).toBe(403);
  });

  it("answers 401 to no token or a bad token from a non-loopback address", async () => {
    const { app, groupA } = await teamSetup();
    const none = await app.inject({ method: "POST", url: `/probe/launch/${groupA}`, remoteAddress: "203.0.113.20" });
    expect(none.statusCode).toBe(401);
    expect(none.json()).toMatchObject({ code: "unauthorized" });
    const bad = await app.inject({ method: "POST", url: `/probe/launch/${groupA}`, headers: { authorization: "Bearer avp_x_y" } });
    expect(bad.statusCode).toBe(401);
  });

  it("acts as the signed-in user on loopback with no token", async () => {
    const { app, owner, groupB } = await teamSetup();
    for (const remoteAddress of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      const answer = await app.inject({ method: "POST", url: `/probe/launch/${groupB}`, remoteAddress });
      expect(answer.statusCode).toBe(200);
      expect(answer.json().actor).toMatchObject({ userId: owner.account.userId(), tokenId: null, via: "local-api", subject: { role: "owner" } });
    }
    const fromUi = await app.inject({ method: "POST", url: `/probe/launch/${groupB}`, headers: { "x-antidetect-via": "ui" } });
    expect(fromUi.json().actor.via).toBe("ui");
  });

  it("allows every request on a core with no team (R113)", async () => {
    const core = createTestCore(createFakeTeamServer());
    const app = probeApp(core);
    const answer = await app.inject({ method: "POST", url: "/probe/launch/any", remoteAddress: "203.0.113.23" });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toEqual({ actor: null });
  });

  it("gives background work the signed-in user", async () => {
    const { owner } = await teamSetup();
    expect(systemActor(owner.account)).toMatchObject({ userId: owner.account.userId(), via: "local-api", tokenId: null });
  });
});

describe("MCP authorize (R112)", () => {
  it("refuses a non-loopback call with no token and admits a token or loopback", async () => {
    const { owner, member } = await teamSetup();
    const authorize = createMcpAuthorize({ account: owner.account, tokens: createAgentTokens({ http: owner.http }) });
    expect(await authorize(undefined, "203.0.113.5")).toBeNull();
    expect(await authorize("Bearer avp_bad_bad", "203.0.113.5")).toBeNull();
    expect(await authorize(`Bearer ${member.token}`, "203.0.113.5")).toBeTypeOf("function");
    expect(await authorize(undefined, "127.0.0.1")).toBeTypeOf("function");
  });
});
