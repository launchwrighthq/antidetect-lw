// R106, server side: after an account flow, no table holds a group key, a
// group name, a password, a session token, an invite code, an agent token
// secret or the recovery code in plaintext; a machine without a wrap gets none.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addUser,
  api,
  createGroup,
  fakeWrap,
  invite,
  register,
  seal,
  setupOwner,
  TEST_PASSWORD,
  type Session,
} from "../support/accountClient.ts";
import { buildTestServer, freshTeamConfig, type TestServer } from "../support/testStack.ts";

let server: TestServer;
let owner: Session;
let member: Session;
let outsider: Session;
const secrets: string[] = [TEST_PASSWORD];
const groupKeys = { a: randomBytes(32), b: randomBytes(32) };
const groupNames = { a: "Plaintext Group Alpha 7731", b: "Plaintext Group Bravo 4410" };
const recoveryCode = "ABCD-EFGH-JKLM-NPQR-STUV-WX";

function keyForms(key: Buffer): string[] {
  return [key.toString("base64"), key.toString("base64url"), key.toString("hex")];
}

async function dumpEveryTable(): Promise<string> {
  const tables = await server.ctx.db.query<{ name: string }>(
    "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
  );
  const parts: string[] = [];
  for (const { name } of tables) {
    const rows = await server.ctx.db.query<{ row: string }>(`SELECT row_to_json(t)::text AS row FROM "${name}" t`);
    parts.push(...rows.map((r) => r.row));
  }
  return parts.join("\n");
}

beforeAll(async () => {
  const config = await freshTeamConfig();
  server = await buildTestServer(config);
  owner = await setupOwner(server.url, config.setupToken);
  secrets.push(owner.token);
  await createGroup(server.url, owner, "g-a", seal(groupKeys.a, groupNames.a), true, [
    fakeWrap("g-a", 1, owner.machineId, groupKeys.a),
    fakeWrap("g-a", 1, null, groupKeys.a),
  ]);
  await createGroup(server.url, owner, "g-b", seal(groupKeys.b, groupNames.b), false, [
    fakeWrap("g-b", 1, owner.machineId, groupKeys.b),
  ]);
  const code = await invite(server.url, owner, "member");
  secrets.push(code);
  member = await register(server.url, code, "member@team.example");
  secrets.push(member.token);
  await api(server.url, "PUT", `/v1/members/${member.userId}/grants`, {
    token: owner.token,
    body: { grants: [{ groupId: "g-a", level: "member" }] },
  });
  await api(server.url, "POST", `/v1/machines/${member.machineId}/approve`, {
    token: owner.token,
    body: { wraps: [fakeWrap("g-a", 1, member.machineId, groupKeys.a)] },
  });
  outsider = await addUser(server.url, owner, "viewer", "viewer@team.example");
  const recovery = await api(server.url, "POST", "/v1/recovery", {
    token: owner.token,
    body: {
      publicKey: randomBytes(32).toString("base64"),
      sealedPrivateKey: seal(randomBytes(32), randomBytes(32)),
      kdf: { salt: randomBytes(16).toString("base64"), n: 32768, r: 8, p: 1 },
    },
  });
  expect(recovery.status).toBe(204);
  const token = await api<{ token: string }>(server.url, "POST", "/v1/tokens", {
    token: member.token,
    body: { name: "ci-token", roleCap: "member", groupIds: ["g-a"], expiresInDays: 30 },
  });
  secrets.push(token.body.token, token.body.token.split("_").slice(2).join("_"));
});
afterAll(() => server.close());

describe("server plaintext scan (R106)", () => {
  it("finds no key, name or secret in any table", async () => {
    const dump = await dumpEveryTable();
    expect(dump).toContain("g-a");
    const forbidden = [
      ...keyForms(groupKeys.a),
      ...keyForms(groupKeys.b),
      groupNames.a,
      groupNames.b,
      recoveryCode,
      ...secrets,
    ];
    for (const value of forbidden) expect(dump.includes(value), `table data holds ${value.slice(0, 12)}...`).toBe(false);
  });

  it("gives a machine only the wraps of groups its user may read", async () => {
    const memberKeys = (await api(server.url, "GET", "/v1/keys", { token: member.token })).body as unknown as {
      groupId: string;
    }[];
    expect(memberKeys.map((k) => k.groupId)).toEqual(["g-a"]);
    const outsiderKeys = await api(server.url, "GET", "/v1/keys", { token: outsider.token });
    expect(outsiderKeys.body).toEqual([]);
  });

  it("refuses a wrap of group B to a member without a grant to it", async () => {
    const answer = await api(server.url, "POST", "/v1/keys/wraps", {
      token: owner.token,
      body: { wraps: [fakeWrap("g-b", 1, member.machineId, groupKeys.b)] },
    });
    expect(answer).toMatchObject({ status: 400, body: { code: "invalid_request" } });
  });

  it("lists the wrap an admin core owes after a new grant", async () => {
    await api(server.url, "PUT", `/v1/members/${outsider.userId}/grants`, {
      token: owner.token,
      body: { grants: [{ groupId: "g-b", level: "viewer" }] },
    });
    const pending = await api(server.url, "GET", "/v1/keys/pending", { token: owner.token });
    expect(pending.body).toMatchObject({
      missing: [{ groupId: "g-b", version: 1, machineId: outsider.machineId }],
      rotations: [],
    });
    const posted = await api(server.url, "POST", "/v1/keys/wraps", {
      token: owner.token,
      body: { wraps: [fakeWrap("g-b", 1, outsider.machineId, groupKeys.b)] },
    });
    expect(posted.status).toBe(204);
    expect((await api(server.url, "GET", "/v1/keys/pending", { token: owner.token })).body).toEqual({ missing: [], rotations: [] });
  });
});
