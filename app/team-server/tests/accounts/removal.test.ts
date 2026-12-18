// R107, server side: revoking a machine or removing a user ends their sessions
// and wraps at once and marks each affected group rotation_due; a rotation to
// version N+1 with a recovery wrap clears it.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
  type Session,
} from "../support/accountClient.ts";
import { buildTestServer, freshTeamConfig, type TestServer } from "../support/testStack.ts";

let server: TestServer;
let owner: Session;
const key = randomBytes(32);
const recoveryPublicKey = randomBytes(32).toString("base64");

async function wrapCount(machineId: string): Promise<number> {
  const [row] = await server.ctx.db.query<{ n: number }>("SELECT count(*)::int AS n FROM key_wraps WHERE machine_id = $1", [machineId]);
  return row!.n;
}

async function rotationDue(groupId: string): Promise<boolean> {
  const groups = (await api(server.url, "GET", "/v1/groups", { token: owner.token })).body as unknown as {
    id: string;
    rotationDue: boolean;
  }[];
  return groups.find((g) => g.id === groupId)!.rotationDue;
}

async function memberWithTwoMachines(email: string): Promise<[Session, Session]> {
  const first = await addUser(server.url, owner, "member", email);
  await api(server.url, "PUT", `/v1/members/${first.userId}/grants`, {
    token: owner.token,
    body: { grants: [{ groupId: "g-a", level: "member" }] },
  });
  const second = await login(server.url, email, TEST_PASSWORD, newMachine(`${email}-2`));
  await api(server.url, "POST", `/v1/machines/${second.machineId}/approve`, { token: owner.token, body: { wraps: [] } });
  const version = (await api<{ keyVersion: number }[]>(server.url, "GET", "/v1/groups", { token: owner.token })).body[0]!.keyVersion;
  const posted = await api(server.url, "POST", "/v1/keys/wraps", {
    token: owner.token,
    body: { wraps: [first, second].map((m) => fakeWrap("g-a", version, m.machineId, key)) },
  });
  expect(posted.status).toBe(204);
  return [first, { ...second, approved: true }];
}

async function rotate(): Promise<void> {
  const current = (await api<{ keyVersion: number }[]>(server.url, "GET", "/v1/groups", { token: owner.token })).body[0]!.keyVersion;
  const pending = await api<{ rotations: { groupId: string; currentVersion: number }[] }>(server.url, "GET", "/v1/keys/pending", {
    token: owner.token,
  });
  expect(pending.body.rotations).toEqual([{ groupId: "g-a", currentVersion: current }]);
  const noRecovery = await api(server.url, "POST", "/v1/groups/g-a/rotate", {
    token: owner.token,
    body: { version: current + 1, wraps: [fakeWrap("g-a", current + 1, owner.machineId, key)] },
  });
  expect(noRecovery).toMatchObject({ status: 400, body: { code: "invalid_request" } });
  const rotated = await api(server.url, "POST", "/v1/groups/g-a/rotate", {
    token: owner.token,
    body: {
      version: current + 1,
      wraps: [fakeWrap("g-a", current + 1, owner.machineId, key), fakeWrap("g-a", current + 1, null, key)],
    },
  });
  expect(rotated).toMatchObject({ status: 200, body: { keyVersion: current + 1, rotationDue: false } });
}

beforeAll(async () => {
  const config = await freshTeamConfig();
  server = await buildTestServer(config);
  owner = await setupOwner(server.url, config.setupToken);
  await createGroup(server.url, owner, "g-a", seal(key, "Group A"), true, [
    fakeWrap("g-a", 1, owner.machineId, key),
    fakeWrap("g-a", 1, null, key),
  ]);
  await api(server.url, "POST", "/v1/recovery", {
    token: owner.token,
    body: { publicKey: recoveryPublicKey, sealedPrivateKey: seal(key, "k"), kdf: { salt: "c2FsdA==", n: 32768, r: 8, p: 1 } },
  });
});
afterAll(() => server.close());

describe("machine revoke (R107)", () => {
  it("ends the machine's session and wraps at once and marks the group rotation_due", async () => {
    const [first, second] = await memberWithTwoMachines("m1@team.example");
    expect(await wrapCount(first.machineId)).toBe(1);
    expect(await rotationDue("g-a")).toBe(false);
    expect((await api(server.url, "POST", `/v1/machines/${first.machineId}/revoke`, { token: owner.token })).status).toBe(200);
    expect((await api(server.url, "GET", "/v1/me", { token: first.token })).status).toBe(401);
    expect((await api(server.url, "GET", "/v1/me", { token: second.token })).status).toBe(200);
    expect(await wrapCount(first.machineId)).toBe(0);
    expect(await wrapCount(second.machineId)).toBe(1);
    expect(await rotationDue("g-a")).toBe(true);
    const relogin = await api(server.url, "POST", "/v1/auth/login", {
      body: { email: first.email, password: TEST_PASSWORD, machine: { name: "x", os: "linux", publicKey: "revoked-key-is-not-this-one" } },
    });
    expect(relogin.status).toBe(200);
    await rotate();
  });
});

describe("user removal and disable (R107)", () => {
  it("removing a user ends every session and wrap of the user and marks the group rotation_due", async () => {
    const [first, second] = await memberWithTwoMachines("m2@team.example");
    const removed = await api(server.url, "DELETE", `/v1/members/${first.userId}`, { token: owner.token });
    expect(removed.status).toBe(204);
    for (const session of [first, second]) {
      expect((await api(server.url, "GET", "/v1/me", { token: session.token })).status).toBe(401);
      expect(await wrapCount(session.machineId)).toBe(0);
    }
    expect(await rotationDue("g-a")).toBe(true);
    const relogin = await api(server.url, "POST", "/v1/auth/login", {
      body: { email: first.email, password: TEST_PASSWORD, machine: newMachine("again") },
    });
    expect(relogin.status).toBe(401);
    await rotate();
  });

  it("disabling a user does the same, and a grant removal drops that group's wraps", async () => {
    const [first, second] = await memberWithTwoMachines("m3@team.example");
    await api(server.url, "PUT", `/v1/members/${first.userId}/grants`, { token: owner.token, body: { grants: [] } });
    expect(await wrapCount(first.machineId)).toBe(0);
    expect(await rotationDue("g-a")).toBe(true);
    await rotate();
    const disabled = await api(server.url, "PATCH", `/v1/members/${first.userId}`, { token: owner.token, body: { disabled: true } });
    expect(disabled).toMatchObject({ status: 200, body: { disabledAt: expect.any(String) } });
    expect((await api(server.url, "GET", "/v1/me", { token: second.token })).status).toBe(401);
  });
});

describe("recovery public key (R107)", () => {
  it("answers the public key to an owner or admin, 403 to a member or viewer, and keeps the bundle owner-only", async () => {
    const admin = await addUser(server.url, owner, "admin", "keys-admin@team.example");
    for (const session of [owner, admin]) {
      const answer = await api(server.url, "GET", "/v1/recovery/public-key", { token: session.token });
      expect(answer).toMatchObject({ status: 200, body: { publicKey: recoveryPublicKey } });
      expect(Object.keys(answer.body)).toEqual(["publicKey"]);
    }
    for (const role of ["member", "viewer"] as const) {
      const session = await addUser(server.url, owner, role, `keys-${role}@team.example`);
      const answer = await api(server.url, "GET", "/v1/recovery/public-key", { token: session.token });
      expect(answer).toMatchObject({ status: 403, body: { code: "forbidden_role" } });
    }
    for (const path of ["/v1/recovery", "/v1/recovery/wraps"]) {
      const answer = await api(server.url, "GET", path, { token: admin.token });
      expect(answer).toMatchObject({ status: 403, body: { code: "forbidden_role" } });
    }
  });
});
