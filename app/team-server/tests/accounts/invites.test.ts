// R103: an invite code makes one user with its role, once, within 7 days.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, invite, newMachine, register, setupOwner, TEST_PASSWORD, type Session } from "../support/accountClient.ts";
import { buildTestServer, freshTeamConfig, type TestServer } from "../support/testStack.ts";

const DAY = 86_400_000;
let server: TestServer;
let owner: Session;
let clock = new Date("2026-11-23T10:00:00Z");

function registerBody(code: string, email: string) {
  return { body: { inviteCode: code, email, password: TEST_PASSWORD, machine: newMachine(`${email}-pc`) } };
}

beforeAll(async () => {
  const config = await freshTeamConfig();
  server = await buildTestServer(config, { now: () => clock });
  owner = await setupOwner(server.url, config.setupToken);
});
afterAll(() => server.close());

describe("invites (R103)", () => {
  it("makes one user with the invite's role and logs member.joined and auth.signed_in once each", async () => {
    const code = await invite(server.url, owner, "viewer");
    const viewer = await register(server.url, code, "viewer@team.example");
    expect(viewer).toMatchObject({ role: "viewer", approved: false });
    const me = await api(server.url, "GET", "/v1/me", { token: viewer.token });
    expect(me.body).toMatchObject({ role: "viewer", machine: { approved: false } });
    const events = await server.ctx.db.query<{ action: string; via: string; actor: string; machine: string }>(
      `SELECT action, via, actor_user_id AS actor, machine_id AS machine FROM activity_events
       WHERE actor_user_id = $1 ORDER BY action`,
      [viewer.userId],
    );
    expect(events).toEqual([
      { action: "auth.signed_in", via: "server", actor: viewer.userId, machine: viewer.machineId },
      { action: "member.joined", via: "server", actor: viewer.userId, machine: viewer.machineId },
    ]);
  });

  it("refuses a used code", async () => {
    const code = await invite(server.url, owner, "member");
    await register(server.url, code, "member@team.example");
    const again = await api(server.url, "POST", "/v1/auth/register", registerBody(code, "other@team.example"));
    expect(again).toMatchObject({ status: 400, body: { code: "invite_invalid" } });
  });

  it("lets exactly one of two parallel registrations use a code", async () => {
    const code = await invite(server.url, owner, "member");
    const answers = await Promise.all([
      api(server.url, "POST", "/v1/auth/register", registerBody(code, "race-a@team.example")),
      api(server.url, "POST", "/v1/auth/register", registerBody(code, "race-b@team.example")),
    ]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 400]);
  });

  it("accepts a code until 7 days and refuses it after", async () => {
    const early = await invite(server.url, owner, "member");
    const late = await invite(server.url, owner, "admin");
    clock = new Date(clock.getTime() + 7 * DAY - 1000);
    expect((await api(server.url, "POST", "/v1/auth/register", registerBody(early, "day7@team.example"))).status).toBe(201);
    clock = new Date(clock.getTime() + 1000);
    const expired = await api(server.url, "POST", "/v1/auth/register", registerBody(late, "day8@team.example"));
    expect(expired).toMatchObject({ status: 400, body: { code: "invite_invalid" } });
  });

  it("refuses an unknown code and an e-mail that exists", async () => {
    const unknown = await api(server.url, "POST", "/v1/auth/register", registerBody("not-a-code", "x@team.example"));
    expect(unknown).toMatchObject({ status: 400, body: { code: "invite_invalid" } });
    const code = await invite(server.url, owner, "member");
    const taken = await api(server.url, "POST", "/v1/auth/register", registerBody(code, "member@team.example"));
    expect(taken.status).toBe(409);
    expect((await register(server.url, code, "fresh@team.example")).role).toBe("member");
  });

  it("keeps only the sha256 of a code", async () => {
    const code = await invite(server.url, owner, "member");
    const rows = await server.ctx.db.query("SELECT row_to_json(i)::text AS row FROM invites i");
    expect(rows.some((row) => String(row.row).includes(code))).toBe(false);
  });
});
