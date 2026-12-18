// An in-process stand-in for the team server, served as a fetch function, so
// the core team modules run their real HTTP client with no container. It keeps
// only what the key, account and token flows of team-sharing spec 2.4 to 2.6
// read, with the server rules those flows depend on.

import { randomBytes, randomUUID } from "node:crypto";
import { openDatabase, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain, type KeychainStore } from "@antidetect/proxy";
import { createTeamStack, type TeamStack } from "../../src/team/teamAccount.ts";
import type {
  AgentTokenRecord,
  GroupGrant,
  KeyWrap,
  RecoveryBundle,
  TeamGroup,
  TeamMachine,
  TeamMember,
  TeamRole,
} from "@antidetect/contracts";

interface User {
  id: string;
  email: string;
  password: string;
  role: TeamRole;
  disabledAt: string | null;
  grants: GroupGrant[];
}

interface Token extends AgentTokenRecord {
  secret: string;
  userId: string;
}

export interface FakeTeamState {
  users: User[];
  sessions: Map<string, { userId: string; machineId: string }>;
  machines: TeamMachine[];
  groups: TeamGroup[];
  wraps: KeyWrap[];
  recovery: RecoveryBundle | null;
  invites: Map<string, TeamRole>;
  tokens: Token[];
}

export interface FakeTeamServer {
  url: string;
  state: FakeTeamState;
  fetch: typeof fetch;
  // While true, every call fails as a network error.
  unreachable: boolean;
  calls: string[];
}

export const SETUP_TOKEN = "setup-token-for-tests";

class Answer {
  constructor(
    readonly status: number,
    readonly body?: unknown,
  ) {}
}

const ADMIN_ROLES: TeamRole[] = ["owner", "admin"];

function fail(status: number, code: string, message: string): never {
  throw new Answer(status, { code, message });
}

export function createFakeTeamServer(url = "https://team.test"): FakeTeamServer {
  const state: FakeTeamState = {
    users: [],
    sessions: new Map(),
    machines: [],
    groups: [],
    wraps: [],
    recovery: null,
    invites: new Map(),
    tokens: [],
  };
  const server: FakeTeamServer = { url, state, unreachable: false, calls: [], fetch: undefined as unknown as typeof fetch };

  function caller(headers: Record<string, string>): { user: User; machineId: string } {
    const token = headers.authorization?.replace(/^Bearer /, "");
    const session = token ? state.sessions.get(token) : undefined;
    const user = session ? state.users.find((entry) => entry.id === session.userId && !entry.disabledAt) : undefined;
    if (!session || !user) fail(401, "unauthorized", "no session");
    return { user, machineId: session.machineId };
  }

  // The role rule of one team-server route, as the real server answers it.
  function callerWithRole(headers: Record<string, string>, roles: TeamRole[]): { user: User; machineId: string } {
    const found = caller(headers);
    if (!roles.includes(found.user.role)) fail(403, "forbidden_role", `role ${found.user.role} may not call this route`);
    return found;
  }

  function mayRead(user: User, groupId: string): boolean {
    return user.role === "owner" || user.role === "admin" || user.grants.some((grant) => grant.groupId === groupId);
  }

  function putWraps(wraps: KeyWrap[]): void {
    for (const wrap of wraps) {
      state.wraps = state.wraps.filter(
        (entry) => !(entry.groupId === wrap.groupId && entry.version === wrap.version && entry.machineId === wrap.machineId),
      );
      state.wraps.push(wrap);
    }
  }

  // Revoke or removal: sessions and wraps go at once, groups go rotation_due (spec 2.6 flow 4).
  function dropMachines(machineIds: string[]): void {
    for (const [token, session] of state.sessions) if (machineIds.includes(session.machineId)) state.sessions.delete(token);
    const touched = new Set(state.wraps.filter((wrap) => wrap.machineId !== null && machineIds.includes(wrap.machineId)).map((wrap) => wrap.groupId));
    state.wraps = state.wraps.filter((wrap) => wrap.machineId === null || !machineIds.includes(wrap.machineId));
    for (const group of state.groups) if (touched.has(group.id)) group.rotationDue = true;
  }

  function member(user: User): TeamMember {
    return { id: user.id, email: user.email, role: user.role, disabledAt: user.disabledAt, grants: user.grants };
  }

  function login(user: User, machine: { name: string; publicKey: string; os: string }) {
    let row = state.machines.find((entry) => entry.userId === user.id && entry.publicKey === machine.publicKey && !entry.revokedAt);
    if (!row) {
      row = {
        id: randomUUID(),
        userId: user.id,
        userEmail: user.email,
        name: machine.name,
        os: machine.os,
        publicKey: machine.publicKey,
        approvedAt: null,
        revokedAt: null,
        lastSeenAt: null,
      };
      state.machines.push(row);
    }
    const sessionToken = randomBytes(24).toString("hex");
    state.sessions.set(sessionToken, { userId: user.id, machineId: row.id });
    return {
      sessionToken,
      user: { id: user.id, email: user.email, role: user.role },
      machine: { id: row.id, name: row.name, approved: row.approvedAt !== null },
    };
  }

  function route(method: string, path: string, headers: Record<string, string>, body: any): Answer {
    const pathname = path.split("?")[0]!;
    const parts = pathname.split("/").filter(Boolean).slice(1);
    const key = `${method} /${parts.map((part, index) => (index > 0 && /[0-9a-f-]{8,}|^avp_|^tok/.test(part) ? ":id" : part)).join("/")}`;
    const id = parts[1];
    switch (key) {
      case "GET /health":
        return new Answer(200, { status: "ok", replicaId: "r1", version: "test" });
      case "POST /setup": {
        if (state.users.length > 0) fail(410, "setup_done", "setup is done");
        if (body.setupToken !== SETUP_TOKEN) fail(403, "forbidden_role", "wrong setup token");
        const user: User = { id: randomUUID(), email: body.email, password: body.password, role: "owner", disabledAt: null, grants: [] };
        state.users.push(user);
        return new Answer(201, { userId: user.id });
      }
      case "POST /auth/login": {
        const user = state.users.find((entry) => entry.email === body.email && entry.password === body.password && !entry.disabledAt);
        if (!user) fail(401, "invalid_credentials", "wrong e-mail or password");
        return new Answer(200, login(user, body.machine));
      }
      case "POST /auth/register": {
        const role = state.invites.get(body.inviteCode);
        if (!role) fail(400, "invite_invalid", "the invite code is not valid");
        state.invites.delete(body.inviteCode);
        const user: User = { id: randomUUID(), email: body.email, password: body.password, role, disabledAt: null, grants: [] };
        state.users.push(user);
        return new Answer(200, login(user, body.machine));
      }
      case "POST /auth/logout": {
        const token = headers.authorization?.replace(/^Bearer /, "") ?? "";
        caller(headers);
        state.sessions.delete(token);
        return new Answer(204);
      }
      case "GET /me": {
        const { user, machineId } = caller(headers);
        const machine = state.machines.find((entry) => entry.id === machineId)!;
        return new Answer(200, {
          user: { id: user.id, email: user.email, role: user.role },
          role: user.role,
          grants: Object.fromEntries(user.grants.map((grant) => [grant.groupId, grant.level])),
          machine: { id: machine.id, name: machine.name, approved: machine.approvedAt !== null, revoked: machine.revokedAt !== null },
        });
      }
      case "GET /machines": {
        const { user } = caller(headers);
        const admin = user.role === "owner" || user.role === "admin";
        return new Answer(200, state.machines.filter((machine) => admin || machine.userId === user.id));
      }
      case "POST /machines/:id/approve": {
        caller(headers);
        const machine = state.machines.find((entry) => entry.id === id);
        if (!machine) fail(404, "not_found", "no machine");
        machine.approvedAt = new Date().toISOString();
        putWraps(body.wraps);
        return new Answer(200, machine);
      }
      case "POST /machines/:id/revoke": {
        caller(headers);
        const machine = state.machines.find((entry) => entry.id === id);
        if (!machine) fail(404, "not_found", "no machine");
        machine.revokedAt = new Date().toISOString();
        dropMachines([machine.id]);
        return new Answer(200, machine);
      }
      case "GET /members":
        caller(headers);
        return new Answer(200, state.users.map(member));
      case "PATCH /members/:id": {
        caller(headers);
        const user = state.users.find((entry) => entry.id === id);
        if (!user) fail(404, "not_found", "no user");
        if (body.role) user.role = body.role;
        return new Answer(200, member(user));
      }
      case "DELETE /members/:id": {
        caller(headers);
        const user = state.users.find((entry) => entry.id === id);
        if (!user) fail(404, "not_found", "no user");
        user.disabledAt = new Date().toISOString();
        dropMachines(state.machines.filter((machine) => machine.userId === user.id).map((machine) => machine.id));
        return new Answer(204);
      }
      case "PUT /members/:id/grants": {
        caller(headers);
        const user = state.users.find((entry) => entry.id === id);
        if (!user) fail(404, "not_found", "no user");
        user.grants = body.grants;
        return new Answer(200, member(user));
      }
      case "POST /invites": {
        caller(headers);
        const code = randomBytes(8).toString("hex");
        state.invites.set(code, body.role);
        return new Answer(200, { code, expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString() });
      }
      case "GET /groups": {
        const { user } = caller(headers);
        return new Answer(200, state.groups.filter((group) => mayRead(user, group.id)));
      }
      case "POST /groups": {
        callerWithRole(headers, ADMIN_ROLES);
        const group: TeamGroup = { id: body.id, nameCt: body.nameCt, isDefault: body.isDefault, keyVersion: 1, rotationDue: false };
        state.groups.push(group);
        putWraps(body.wraps);
        return new Answer(200, group);
      }
      case "POST /groups/:id/rotate": {
        callerWithRole(headers, ADMIN_ROLES);
        const group = state.groups.find((entry) => entry.id === id);
        if (!group) fail(404, "not_found", "no group");
        group.keyVersion = body.version;
        group.rotationDue = false;
        putWraps(body.wraps);
        return new Answer(200, group);
      }
      case "GET /keys": {
        const { machineId } = caller(headers);
        return new Answer(200, state.wraps.filter((wrap) => wrap.machineId === machineId));
      }
      case "GET /recovery/wraps": {
        callerWithRole(headers, ["owner"]);
        return new Answer(200, state.wraps.filter((wrap) => wrap.machineId === null));
      }
      case "GET /keys/pending": {
        callerWithRole(headers, ADMIN_ROLES);
        const missing = [];
        for (const machine of state.machines) {
          const owner = state.users.find((user) => user.id === machine.userId)!;
          if (!machine.approvedAt || machine.revokedAt || owner.disabledAt) continue;
          for (const group of state.groups) {
            if (group.rotationDue || !mayRead(owner, group.id)) continue;
            const has = state.wraps.some((wrap) => wrap.groupId === group.id && wrap.version === group.keyVersion && wrap.machineId === machine.id);
            if (!has) missing.push({ groupId: group.id, version: group.keyVersion, machineId: machine.id, machinePublicKey: machine.publicKey });
          }
        }
        const rotations = state.groups.filter((group) => group.rotationDue).map((group) => ({ groupId: group.id, currentVersion: group.keyVersion }));
        return new Answer(200, { missing, rotations });
      }
      case "POST /keys/wraps":
        callerWithRole(headers, ADMIN_ROLES);
        putWraps(body.wraps);
        return new Answer(204);
      case "GET /recovery":
        callerWithRole(headers, ["owner"]);
        if (!state.recovery) fail(404, "not_found", "no recovery key");
        return new Answer(200, state.recovery);
      case "GET /recovery/public-key":
        callerWithRole(headers, ADMIN_ROLES);
        if (!state.recovery) fail(404, "not_found", "no recovery key");
        return new Answer(200, { publicKey: state.recovery.publicKey });
      case "POST /recovery":
        callerWithRole(headers, ["owner"]);
        state.recovery = body;
        return new Answer(204);
      case "GET /tokens": {
        const { user } = caller(headers);
        return new Answer(200, state.tokens.filter((token) => token.userId === user.id).map(publicToken));
      }
      case "POST /tokens": {
        const { user } = caller(headers);
        const tokenId = `tok${randomBytes(4).toString("hex")}`;
        const secret = randomBytes(16).toString("hex");
        const token: Token = {
          id: tokenId,
          name: body.name,
          roleCap: body.roleCap,
          groupIds: body.groupIds,
          expiresAt: new Date(Date.now() + body.expiresInDays * 86_400_000).toISOString(),
          revokedAt: null,
          lastUsedAt: null,
          secret,
          userId: user.id,
        };
        state.tokens.push(token);
        return new Answer(200, { token: `avp_${tokenId}_${secret}`, record: publicToken(token) });
      }
      case "DELETE /tokens/:id": {
        caller(headers);
        const token = state.tokens.find((entry) => entry.id === id);
        if (token) token.revokedAt = new Date().toISOString();
        return new Answer(204);
      }
      case "POST /tokens/introspect": {
        caller(headers);
        const [, tokenId, secret] = String(body.token).split("_");
        const token = state.tokens.find((entry) => entry.id === tokenId && entry.secret === secret && !entry.revokedAt);
        if (!token) return new Answer(200, { active: false });
        return new Answer(200, {
          active: true,
          tokenId: token.id,
          name: token.name,
          userId: token.userId,
          roleCap: token.roleCap,
          groupIds: token.groupIds,
          expiresAt: token.expiresAt,
        });
      }
      default:
        return fail(404, "not_found", `no fake route ${key}`);
    }
  }

  server.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const target = new URL(String(input));
    const method = init?.method ?? "GET";
    server.calls.push(`${method} ${target.pathname}`);
    if (server.unreachable || target.origin !== new URL(url).origin) throw new TypeError("fetch failed");
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    let answer: Answer;
    try {
      answer = route(method, `${target.pathname}${target.search}`, headers, body);
    } catch (error) {
      if (!(error instanceof Answer)) throw error;
      answer = error;
    }
    if (answer.status === 204) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  return server;
}

function publicToken(token: Token): AgentTokenRecord {
  const { secret: _secret, userId: _userId, ...record } = token;
  return record;
}

export interface TestClock {
  now: () => Date;
  advance(ms: number): void;
}

export function testClock(start = Date.parse("2026-11-23T10:00:00Z")): TestClock {
  let at = start;
  return { now: () => new Date(at), advance: (ms) => (at += ms) };
}

export interface TestCore extends TeamStack {
  db: Db;
  keychain: KeychainStore;
}

// One core with its own app.db and keychain: a fresh data folder.
export function createTestCore(server: FakeTeamServer, clock: TestClock = testClock()): TestCore {
  const db = openDatabase(":memory:");
  const keychain = createInMemoryKeychain();
  return { db, keychain, ...createTeamStack({ db, keychain, fetchImpl: server.fetch, now: clock.now }) };
}

export const OWNER = { email: "owner@example.com", password: "owner password 1" };

// A server with its owner set up through the owner core.
export async function ownerCore(server: FakeTeamServer, clock?: TestClock): Promise<TestCore & { recoveryCode: string }> {
  const core = createTestCore(server, clock);
  const { recoveryCode } = await core.account.setup({
    serverUrl: server.url,
    setupToken: SETUP_TOKEN,
    ...OWNER,
    machineName: "laptop",
  });
  return { ...core, recoveryCode };
}

// A new user joins with an invite of the given role, on a fresh core.
export async function joinedCore(
  server: FakeTeamServer,
  owner: TestCore,
  role: TeamRole,
  email: string,
  clock?: TestClock,
): Promise<TestCore> {
  const invite = await owner.http.request<{ code: string }>("POST", "/v1/invites", { role });
  const core = createTestCore(server, clock);
  await core.account.join({ serverUrl: server.url, inviteCode: invite.code, email, password: "member password 1", machineName: email });
  return core;
}
