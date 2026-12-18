// R102: a right password gives a session; ten wrong passwords in 15 minutes
// block the e-mail for 15 minutes on every replica.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ServerConfig } from "../../src/config.ts";
import { api, newMachine, setupOwner, TEST_PASSWORD } from "../support/accountClient.ts";
import { buildTestServer, freshTeamConfig, startReplicas, type Replica, type TestServer } from "../support/testStack.ts";

const EMAIL = "owner@team.example";
const MINUTE = 60_000;

function loginBody(password: string) {
  return { body: { email: EMAIL, password, machine: newMachine("laptop") } };
}

describe("login across two replica processes (R102)", () => {
  let config: ServerConfig;
  let replicas: Replica[];

  beforeAll(async () => {
    config = await freshTeamConfig();
    replicas = await startReplicas(config, 2);
  });
  afterAll(async () => {
    await Promise.all((replicas ?? []).map((replica) => replica.stop()));
  });

  it("runs two replicas with distinct ids", async () => {
    const ids = await Promise.all(replicas.map(async (r) => (await api<{ replicaId: string }>(r.url, "GET", "/v1/health")).body.replicaId));
    expect(new Set(ids).size).toBe(2);
    expect(ids).toEqual(replicas.map((r) => r.replicaId));
  });

  it("gives a session for the right password, usable on the other replica", async () => {
    const [a, b] = replicas as [Replica, Replica];
    await setupOwner(a.url, config.setupToken, EMAIL);
    const answer = await api<{ sessionToken: string }>(a.url, "POST", "/v1/auth/login", loginBody(TEST_PASSWORD));
    expect(answer.status).toBe(200);
    const me = await api(b.url, "GET", "/v1/me", { token: answer.body.sessionToken });
    expect(me).toMatchObject({ status: 200, body: { user: { email: EMAIL, role: "owner" } } });
  });

  it("blocks the e-mail on both replicas after ten failures split between them", async () => {
    const [a, b] = replicas as [Replica, Replica];
    for (let i = 0; i < 10; i += 1) {
      const answer = await api((i % 2 === 0 ? a : b).url, "POST", "/v1/auth/login", loginBody("wrong password"));
      expect(answer).toMatchObject({ status: 401, body: { code: "invalid_credentials" } });
    }
    for (const replica of [a, b]) {
      const answer = await api(replica.url, "POST", "/v1/auth/login", loginBody(TEST_PASSWORD));
      expect(answer).toMatchObject({ status: 429, body: { code: "login_blocked" } });
    }
    const failed = await (async () => {
      const client = new pg.Client({ connectionString: config.databaseUrl });
      await client.connect();
      try {
        const events = await client.query("SELECT count(*)::int AS n FROM activity_events WHERE action = 'auth.sign_in_failed'");
        // The block has run its 15 minutes once every failure is older than that.
        await client.query("UPDATE login_attempts SET at = at - interval '15 minutes 1 second' WHERE email = $1", [EMAIL]);
        return events.rows[0].n as number;
      } finally {
        await client.end();
      }
    })();
    expect(failed).toBe(10);
    for (const replica of [a, b]) {
      expect((await api(replica.url, "POST", "/v1/auth/login", loginBody(TEST_PASSWORD))).status).toBe(200);
    }
  });
});

describe("login block timing with an injected clock (R102)", () => {
  let server: TestServer;
  let clock = new Date("2026-11-23T10:00:00Z");

  beforeAll(async () => {
    const config = await freshTeamConfig();
    server = await buildTestServer(config, { now: () => clock });
    await setupOwner(server.url, config.setupToken, EMAIL);
  });
  afterAll(() => server.close());

  const at = (ms: number) => {
    clock = new Date(Date.parse("2026-11-23T10:00:00Z") + ms);
  };

  it("does not block nine failures, blocks the tenth for exactly 15 minutes", async () => {
    for (let i = 0; i < 9; i += 1) {
      at((i + 1) * MINUTE);
      expect((await api(server.url, "POST", "/v1/auth/login", loginBody("nope"))).status).toBe(401);
    }
    at(9 * MINUTE + 30_000);
    expect((await api(server.url, "POST", "/v1/auth/login", loginBody("nope"))).status).toBe(401);
    at(9 * MINUTE + 31_000);
    const blocked = await api<{ retryAt: string }>(server.url, "POST", "/v1/auth/login", loginBody(TEST_PASSWORD));
    expect(blocked).toMatchObject({ status: 429, body: { code: "login_blocked", retryAt: "2026-11-23T10:24:30.000Z" } });
    at(24 * MINUTE + 29_000);
    expect((await api(server.url, "POST", "/v1/auth/login", loginBody(TEST_PASSWORD))).status).toBe(429);
    at(24 * MINUTE + 30_000);
    expect((await api(server.url, "POST", "/v1/auth/login", loginBody(TEST_PASSWORD))).status).toBe(200);
  });

  it("counts only failures within 15 minutes of each other", async () => {
    for (let i = 0; i < 10; i += 1) {
      at(30 * MINUTE + i * 2 * MINUTE);
      expect((await api(server.url, "POST", "/v1/auth/login", loginBody("nope"))).status).toBe(401);
    }
    expect((await api(server.url, "POST", "/v1/auth/login", loginBody(TEST_PASSWORD))).status).toBe(200);
  });

  it("refuses a disabled user's right password as invalid_credentials", async () => {
    at(60 * MINUTE);
    await server.ctx.db.query("UPDATE users SET disabled_at = $1", [clock]);
    const answer = await api(server.url, "POST", "/v1/auth/login", loginBody(TEST_PASSWORD));
    expect(answer).toMatchObject({ status: 401, body: { code: "invalid_credentials" } });
  });
});
