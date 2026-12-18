// GET /api/activity and /api/activity.csv over an in-process stand-in for
// GET /v1/events (team-sharing spec 2.11). R304, core part: the filters reach
// the server, names open with the group key, an admin gets a CSV and a member
// gets 403. R305: the core shows what the server scoped and adds nothing.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import type { ListEventsResponse, TeamEventOut, TeamRole, TeamState, TeamStatus } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { HttpError } from "../../src/errors.ts";
import { createActivityQuery, csvCell } from "../../src/team/activityQuery.ts";
import { registerActivityRoutes } from "../../src/team/activityRoutes.ts";
import { encryptName, generateGroupKey } from "../../src/team/teamCrypto.ts";
import type { TeamHttp } from "../../src/team/teamHttp.ts";
import { createTeamKeyring } from "../../src/team/teamKeyring.ts";
import type { TeamActor } from "../../src/team/teamAuth.ts";

const keyG1 = generateGroupKey();
const keyG2 = generateGroupKey();

function serverEvent(id: string, groupId: string, name: string, at: string, receivedAt: string, key: Buffer): TeamEventOut {
  return {
    id,
    at,
    receivedAt,
    actorUserId: "user-2",
    actorEmail: "member@example.com",
    actorTokenId: null,
    via: "ui",
    machineId: "machine-desktop",
    machineName: "linux-desktop",
    action: "profile.launched",
    profileId: `p-${id}`,
    groupId,
    nameCt: encryptName(key, groupId, name),
    detail: { display: "hidden" },
  };
}

describe("activity routes", () => {
  let dir: string;
  let db: Db;
  let app: FastifyInstance;
  let state: TeamState;
  let role: TeamRole;
  let calls: string[];
  let tokenHeaders: (string | undefined)[];
  // What the teamAuth hook would set on the request.
  let actor: TeamActor | null;
  // The answer of the stand-in server per call, keyed by cursor.
  let pages: Map<string, ListEventsResponse>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "activity-routes-"));
    db = openDatabase(join(dir, "app.db"));
    state = "online";
    role = "admin";
    calls = [];
    tokenHeaders = [];
    actor = null;
    pages = new Map();
    const http: Pick<TeamHttp, "request"> = {
      request: async <T,>(method: string, path: string, _body?: unknown, options?: { agentTokenId?: string }): Promise<T> => {
        calls.push(`${method} ${path}`);
        tokenHeaders.push(options?.agentTokenId);
        const cursor = new URL(path, "https://team.test").searchParams.get("cursor") ?? "";
        const page = pages.get(cursor);
        if (!page) throw new Error(`no stub page for cursor ${cursor}`);
        return structuredClone(page) as T;
      },
    };
    const keyring = createTeamKeyring({ http: http as TeamHttp, db, machineKey: async () => null, machineId: () => "machine-laptop" });
    keyring.install("g1", 1, keyG1);
    const status = (): TeamStatus => ({
      state,
      serverUrl: "https://team.test",
      user: { id: "user-1", email: "me@example.com" },
      role,
      machine: null,
      lastContactAt: null,
    });
    const account = { status, subject: () => ({ role, grants: { g1: "member" as const } }) };
    app = Fastify({ logger: false });
    app.decorateRequest("teamActor", null);
    app.addHook("onRequest", async (request) => {
      request.teamActor = actor;
    });
    app.setErrorHandler((error: unknown, _request, reply) => {
      if (!(error instanceof HttpError)) throw error;
      reply.code(error.statusCode).send({ ...error.fields, message: error.message, code: error.code });
    });
    registerActivityRoutes(app, { query: createActivityQuery({ http, keyring, account }), account });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("R304: passes every filter to the server and opens the names", async () => {
    pages.set("abc", {
      events: [serverEvent("e1", "g1", "Shop 1", "2026-11-23T10:00:00.000Z", "2026-11-23T10:00:05.000Z", keyG1)],
      cursor: "next-1",
    });
    const response = await app.inject({
      method: "GET",
      url: "/api/activity?profile=p1&user=user-2&machine=machine-desktop&action=profile.launched&from=2026-11-01T00:00:00Z&to=2026-11-30T00:00:00Z&cursor=abc",
    });
    expect(response.statusCode).toBe(200);
    const sent = new URL(calls[0]!.replace("GET ", ""), "https://team.test");
    expect(sent.pathname).toBe("/v1/events");
    expect(Object.fromEntries(sent.searchParams)).toEqual({
      profile: "p1",
      user: "user-2",
      machine: "machine-desktop",
      action: "profile.launched",
      from: "2026-11-01T00:00:00.000Z",
      to: "2026-11-30T00:00:00.000Z",
      cursor: "abc",
    });
    const body = response.json();
    expect(body.cursor).toBe("next-1");
    expect(body.events).toEqual([
      {
        id: "e1",
        at: "2026-11-23T10:00:00.000Z",
        receivedAt: null,
        userId: "user-2",
        user: "member@example.com",
        tokenName: null,
        via: "ui",
        machineId: "machine-desktop",
        machineName: "linux-desktop",
        action: "profile.launched",
        profileId: "p-e1",
        profileName: "Shop 1",
        groupId: "g1",
        detail: { display: "hidden" },
      },
    ]);
  });

  it("keeps the server time of an event that arrived over 120 s late, and the token name", async () => {
    const late = serverEvent("e1", "g1", "Shop 1", "2026-11-23T10:00:00.000Z", "2026-11-23T12:00:00.000Z", keyG1);
    late.actorTokenId = "tok-1";
    late.via = "agent-token";
    late.detail = { display: "hidden", actorTokenName: "worker-desktop" };
    pages.set("", { events: [late], cursor: null });
    const [view] = (await app.inject({ method: "GET", url: "/api/activity" })).json().events;
    expect(view.receivedAt).toBe("2026-11-23T12:00:00.000Z");
    expect(view.tokenName).toBe("worker-desktop");
    expect(view.detail).toEqual({ display: "hidden" });
  });

  it("R305: shows the events the server scoped for a member and adds none", async () => {
    role = "member";
    pages.set("", {
      events: [serverEvent("e1", "g1", "Shop 1", "2026-11-23T10:00:00.000Z", "2026-11-23T10:00:01.000Z", keyG1)],
      cursor: null,
    });
    const body = (await app.inject({ method: "GET", url: "/api/activity" })).json();
    expect(calls).toEqual(["GET /v1/events"]);
    expect(body.events.map((event: { id: string }) => event.id)).toEqual(["e1"]);
  });

  it("R305: sends the agent token to the server and narrows its answer to the token's groups", async () => {
    actor = {
      userId: "user-1",
      tokenId: "tok-1",
      tokenName: "worker-desktop",
      via: "agent-token",
      subject: { role: "admin", grants: { g1: "admin" }, groupScope: ["g1"] },
    };
    pages.set("", {
      events: [
        serverEvent("e1", "g1", "Shop 1", "2026-11-23T10:00:00.000Z", "2026-11-23T10:00:01.000Z", keyG1),
        serverEvent("e2", "g2", "Shop 2", "2026-11-23T10:00:00.000Z", "2026-11-23T10:00:01.000Z", keyG2),
      ],
      cursor: null,
    });
    const body = (await app.inject({ method: "GET", url: "/api/activity" })).json();
    expect(tokenHeaders).toEqual(["tok-1"]);
    expect(body.events.map((event: { id: string }) => event.id)).toEqual(["e1"]);
  });

  it("R304: refuses the CSV to an agent token capped at member, whatever the user's role", async () => {
    actor = {
      userId: "user-1",
      tokenId: "tok-2",
      tokenName: "agent",
      via: "agent-token",
      subject: { role: "member", grants: { g1: "member" }, groupScope: ["g1"] },
    };
    const response = await app.inject({ method: "GET", url: "/api/activity.csv" });
    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe("forbidden_role");
  });

  it("shows the profile id when the group key is not on this machine", async () => {
    pages.set("", {
      events: [serverEvent("e2", "g2", "Hidden group shop", "2026-11-23T10:00:00.000Z", "2026-11-23T10:00:01.000Z", keyG2)],
      cursor: null,
    });
    const response = await app.inject({ method: "GET", url: "/api/activity" });
    expect(response.json().events[0].profileName).toBe("p-e2");
    expect(response.body).not.toContain("Hidden group shop");
  });

  it("R304: gives an admin the whole filtered log as CSV with names opened and formulas defused", async () => {
    pages.set("", {
      events: [serverEvent("e1", "g1", "=HYPERLINK(\"http://x\")", "2026-11-23T10:00:00.000Z", "2026-11-23T10:00:01.000Z", keyG1)],
      cursor: "page-2",
    });
    pages.set("page-2", {
      events: [serverEvent("e2", "g1", "Shop, 2", "2026-11-23T10:01:00.000Z", "2026-11-23T10:01:01.000Z", keyG1)],
      cursor: null,
    });
    const response = await app.inject({ method: "GET", url: "/api/activity.csv?action=profile.launched" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/csv");
    expect(calls).toEqual(["GET /v1/events?action=profile.launched", "GET /v1/events?action=profile.launched&cursor=page-2"]);
    const lines = response.body.trimEnd().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("at,receivedAt,user,token,via,machine,action,profileId,profile,groupId,detail");
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(lines[2]).toContain(`"Shop, 2"`);
  });

  it("R304: refuses the CSV to a member with 403 forbidden_role", async () => {
    role = "member";
    const response = await app.inject({ method: "GET", url: "/api/activity.csv" });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "forbidden_role", role: "member" });
    expect(calls).toEqual([]);
  });

  it("answers 409 team_offline on both routes away from the server", async () => {
    state = "offline";
    for (const url of ["/api/activity", "/api/activity.csv"]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode).toBe(409);
      expect(response.json().code).toBe("team_offline");
    }
    expect(calls).toEqual([]);
  });

  it("refuses an unknown action and a bad time with 400", async () => {
    expect((await app.inject({ method: "GET", url: "/api/activity?action=profile.hacked" })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/activity?from=yesterday" })).statusCode).toBe(400);
  });

  it("defuses every formula lead character in a CSV cell", () => {
    for (const lead of ["=", "+", "-", "@", "\t", "\r"]) expect(csvCell(`${lead}1+1`)).toBe(`"'${lead}1+1"`);
    expect(csvCell("plain")).toBe('"plain"');
  });
});
