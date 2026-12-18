// R104, account rows of the spec 2.5 table: invite, role change, grants,
// groups, machine approve and revoke, the token cap and the ownership
// transfer, per role. A refusal is 403 forbidden_role with action and role.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TeamRole } from "@antidetect/contracts";
import {
  addUser,
  api,
  createGroup,
  fakeWrap,
  login,
  newMachine,
  seal,
  setupOwner,
  TEST_PASSWORD,
  type Answer,
  type Session,
} from "../support/accountClient.ts";
import { buildTestServer, freshTeamConfig, type TestServer } from "../support/testStack.ts";

let server: TestServer;
const users = {} as Record<TeamRole, Session>;
const groupKey = randomBytes(32);

function expectForbidden(answer: Answer, action: string, role: TeamRole): void {
  expect(answer).toMatchObject({ status: 403, body: { code: "forbidden_role", action, role } });
}

const call = (as: Session, method: string, path: string, body?: unknown) =>
  api(server.url, method, path, { token: as.token, body });

beforeAll(async () => {
  const config = await freshTeamConfig();
  server = await buildTestServer(config);
  users.owner = await setupOwner(server.url, config.setupToken);
  await createGroup(server.url, users.owner, "g-default", seal(groupKey, "Default"), true, [
    fakeWrap("g-default", 1, users.owner.machineId, groupKey),
  ]);
  await createGroup(server.url, users.owner, "g-b", seal(groupKey, "Group B"), false, []);
  for (const role of ["admin", "member", "viewer"] as const) {
    users[role] = await addUser(server.url, users.owner, role, `${role}@team.example`);
  }
  for (const role of ["member", "viewer"] as const) {
    const grants = [{ groupId: "g-default", level: role }];
    expect((await call(users.owner, "PUT", `/v1/members/${users[role].userId}/grants`, { grants })).status).toBe(200);
  }
});
afterAll(() => server.close());

describe("invite (R104)", () => {
  it.each(["owner", "admin"] as const)("lets the %s invite a member", async (role) => {
    expect((await call(users[role], "POST", "/v1/invites", { role: "member" })).status).toBe(201);
  });
  it.each(["member", "viewer"] as const)("refuses the %s", async (role) => {
    expectForbidden(await call(users[role], "POST", "/v1/invites", { role: "viewer" }), "team.manage_members", role);
  });
  it("refuses an admin an owner invite", async () => {
    expectForbidden(await call(users.admin, "POST", "/v1/invites", { role: "owner" }), "team.manage_members", "admin");
  });
});

describe("role change (R104)", () => {
  it("lets an admin change a viewer, and refuses the admin on the owner", async () => {
    const target = await addUser(server.url, users.owner, "viewer", "temp@team.example");
    expect((await call(users.admin, "PATCH", `/v1/members/${target.userId}`, { role: "member" })).body).toMatchObject({
      role: "member",
    });
    expectForbidden(await call(users.admin, "PATCH", `/v1/members/${users.owner.userId}`, { role: "admin" }), "team.manage_members", "admin");
    expectForbidden(await call(users.admin, "PATCH", `/v1/members/${target.userId}`, { role: "owner" }), "team.manage_members", "admin");
  });
  it.each(["member", "viewer"] as const)("refuses the %s", async (role) => {
    expectForbidden(await call(users[role], "PATCH", `/v1/members/${users.viewer.userId}`, { role: "member" }), "team.manage_members", role);
  });
});

describe("grants and groups (R104)", () => {
  it("lets owner and admin set grants", async () => {
    for (const role of ["owner", "admin"] as const) {
      const grants = [{ groupId: "g-default", level: "member" }];
      expect((await call(users[role], "PUT", `/v1/members/${users.member.userId}/grants`, { grants })).status).toBe(200);
    }
  });
  it.each(["member", "viewer"] as const)("refuses the %s grants and group creation", async (role) => {
    const grants = [{ groupId: "g-b", level: "member" }];
    expectForbidden(await call(users[role], "PUT", `/v1/members/${users[role].userId}/grants`, { grants }), "team.manage_members", role);
    const group = { id: `g-${role}`, nameCt: seal(groupKey, "x"), isDefault: false, wraps: [] };
    expectForbidden(await call(users[role], "POST", "/v1/groups", group), "team.manage_members", role);
  });
  it("hides an ungranted group from a member", async () => {
    const groups = await call(users.member, "GET", "/v1/groups");
    expect((groups.body as unknown as { id: string }[]).map((g) => g.id)).toEqual(["g-default"]);
  });
});

describe("machine approve and revoke (R104)", () => {
  it.each(["member", "viewer"] as const)("lets the %s approve and revoke an own machine only", async (role) => {
    const second = await login(server.url, users[role].email, TEST_PASSWORD, newMachine(`${role}-second`));
    expect(second.approved).toBe(false);
    expect((await call(users[role], "POST", `/v1/machines/${second.machineId}/approve`, { wraps: [] })).status).toBe(200);
    expect((await call(users[role], "POST", `/v1/machines/${second.machineId}/revoke`)).status).toBe(200);
    expectForbidden(await call(users[role], "POST", `/v1/machines/${users.admin.machineId}/revoke`), "machine.approve", role);
    const other = await login(server.url, users.admin.email, TEST_PASSWORD, newMachine(`admin-for-${role}`));
    expectForbidden(await call(users[role], "POST", `/v1/machines/${other.machineId}/approve`, { wraps: [] }), "machine.approve", role);
  });
  it("lets an admin approve another user's machine", async () => {
    const pending = await login(server.url, users.viewer.email, TEST_PASSWORD, newMachine("viewer-third"));
    expect((await call(users.admin, "POST", `/v1/machines/${pending.machineId}/approve`, { wraps: [] })).status).toBe(200);
  });
  it("refuses an approval from a machine that is not approved", async () => {
    const pendingAdmin = await login(server.url, users.admin.email, TEST_PASSWORD, newMachine("admin-pending"));
    const target = await login(server.url, users.member.email, TEST_PASSWORD, newMachine("member-target"));
    const answer = await call(pendingAdmin, "POST", `/v1/machines/${target.machineId}/approve`, { wraps: [] });
    expect(answer).toMatchObject({ status: 403, body: { code: "machine_not_approved" } });
  });
  it("lists every machine for an admin and own machines for a viewer", async () => {
    const all = (await call(users.admin, "GET", "/v1/machines")).body as unknown as { userId: string }[];
    expect(new Set(all.map((m) => m.userId)).size).toBeGreaterThan(1);
    const own = (await call(users.viewer, "GET", "/v1/machines")).body as unknown as { userId: string }[];
    expect(own.every((m) => m.userId === users.viewer.userId)).toBe(true);
  });
});

describe("agent token cap (R104)", () => {
  const token = (roleCap: TeamRole, groupIds: string[]) => ({ name: "ci-token", roleCap, groupIds, expiresInDays: 30 });

  it("lets every role create a token capped at its role and groups", async () => {
    expect((await call(users.owner, "POST", "/v1/tokens", token("owner", ["g-default", "g-b"]))).status).toBe(201);
    expect((await call(users.admin, "POST", "/v1/tokens", token("member", ["g-b"]))).status).toBe(201);
    expect((await call(users.member, "POST", "/v1/tokens", token("member", ["g-default"]))).status).toBe(201);
    expect((await call(users.viewer, "POST", "/v1/tokens", token("viewer", ["g-default"]))).status).toBe(201);
  });
  it("refuses a role above the creator's and a group outside the creator's", async () => {
    expectForbidden(await call(users.member, "POST", "/v1/tokens", token("admin", [])), "token.create", "member");
    expectForbidden(await call(users.viewer, "POST", "/v1/tokens", token("member", ["g-default"])), "token.create", "viewer");
    expectForbidden(await call(users.member, "POST", "/v1/tokens", token("member", ["g-b"])), "token.create", "member");
    expectForbidden(await call(users.admin, "POST", "/v1/tokens", token("owner", [])), "token.create", "admin");
  });
  it("introspects a token for its own user only and caps a request that names it", async () => {
    const created = await call(users.admin, "POST", "/v1/tokens", token("viewer", ["g-b"]));
    const { token: text, record } = created.body as unknown as { token: string; record: { id: string } };
    const self = await call(users.admin, "POST", "/v1/tokens/introspect", { token: text });
    expect(self.body).toMatchObject({ active: true, tokenId: record.id, roleCap: "viewer", groupIds: ["g-b"] });
    expect((await call(users.member, "POST", "/v1/tokens/introspect", { token: text })).body).toEqual({ active: false });
    expect((await call(users.admin, "POST", "/v1/tokens/introspect", { token: `${text}x` })).body).toEqual({ active: false });
    const capped = await api(server.url, "POST", "/v1/invites", {
      token: users.admin.token,
      headers: { "x-team-agent-token-id": record.id },
      body: { role: "member" },
    });
    expectForbidden(capped, "team.manage_members", "viewer");
    const me = await api(server.url, "GET", "/v1/me", { token: users.admin.token, headers: { "x-team-agent-token-id": record.id } });
    expect(me.body).toMatchObject({ role: "viewer", grants: { "g-b": "viewer" } });
    expect((await call(users.admin, "DELETE", `/v1/tokens/${record.id}`)).status).toBe(204);
    const revoked = await api(server.url, "GET", "/v1/me", { token: users.admin.token, headers: { "x-team-agent-token-id": record.id } });
    expect(revoked).toMatchObject({ status: 401, body: { code: "unauthorized" } });
    expect((await call(users.admin, "POST", "/v1/tokens/introspect", { token: text })).body).toEqual({ active: false });
  });
});

describe("ownership transfer (R104)", () => {
  it.each(["admin", "member", "viewer"] as const)("refuses the %s", async (role) => {
    expectForbidden(await call(users[role], "POST", "/v1/owner/transfer", { userId: users[role].userId }), "team.transfer_owner", role);
  });
  it("moves the owner role from the owner to an admin", async () => {
    const answer = await call(users.owner, "POST", "/v1/owner/transfer", { userId: users.admin.userId });
    expect(answer).toMatchObject({ status: 200, body: { role: "owner" } });
    const roles = await server.ctx.db.query<{ role: string }>("SELECT role FROM users WHERE id = ANY($1) ORDER BY role", [
      [users.owner.userId, users.admin.userId],
    ]);
    expect(roles.map((r) => r.role)).toEqual(["admin", "owner"]);
  });
});
