// The activity log of team-sharing spec 2.11 over a real app.db and an
// in-process stand-in for POST /v1/events. R301: each action of the 2.11 table
// reaches the server once with user, token, via, machine and time, and a name
// only as nameCt. R302: offline events wait in the outbox and arrive once each
// with their own time; a resend after a lost answer stays one event.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACTIVITY_ACTIONS, type ActivityAction, type TeamEventIn, type TeamState, type TeamStatus } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { ActivityOutbox } from "../../src/team/activityOutbox.ts";
import { createActivityLog, type ActivityLog, type LocalActivityEvent } from "../../src/team/activityLog.ts";
import { decryptName, generateGroupKey } from "../../src/team/teamCrypto.ts";
import { TeamUnreachableError } from "../../src/team/teamHttp.ts";
import { createTeamKeyring, type TeamKeyring } from "../../src/team/teamKeyring.ts";
import type { TeamHttp } from "../../src/team/teamHttp.ts";
import type { TeamActor } from "../../src/team/teamAuth.ts";

const GROUP = "g1";

interface StoredEvent {
  event: TeamEventIn;
  userId: string;
  machineId: string;
}

// The server side of POST /v1/events: the session gives user and machine, and
// a known id counts as a duplicate. "lose-answer" stores, then fails the reply.
interface FakeEventServer {
  http: Pick<TeamHttp, "request">;
  posts: TeamEventIn[][];
  stored: Map<string, StoredEvent>;
  duplicates: number;
  mode: "up" | "down" | "lose-answer";
}

function fakeEventServer(session: () => { userId: string; machineId: string }): FakeEventServer {
  const server: FakeEventServer = {
    posts: [],
    stored: new Map(),
    duplicates: 0,
    mode: "up",
    http: {
      request: async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
        if (method !== "POST" || path !== "/v1/events") throw new Error(`unexpected call ${method} ${path}`);
        if (server.mode === "down") throw new TeamUnreachableError("https://team.test", "connection refused");
        const events = structuredClone((body as { events: TeamEventIn[] }).events);
        server.posts.push(events);
        let accepted = 0;
        for (const event of events) {
          if (server.stored.has(event.id)) server.duplicates += 1;
          else {
            server.stored.set(event.id, { event, ...session() });
            accepted += 1;
          }
        }
        if (server.mode === "lose-answer") throw new TeamUnreachableError("https://team.test", "the answer was lost");
        return { accepted, duplicates: events.length - accepted } as T;
      },
    },
  };
  return server;
}

function activityActor(via: TeamActor["via"]): TeamActor {
  const token = via === "agent-token";
  return {
    userId: "user-1",
    tokenId: token ? "tok-1" : null,
    tokenName: token ? "worker-desktop" : null,
    via,
    subject: { role: "admin", grants: {} },
  };
}
const SAMPLE_DETAIL: Partial<Record<ActivityAction, LocalActivityEvent["detail"]>> = {
  "profile.launched": { display: "hidden", revisionDownloaded: 3 },
  "profile.stopped": { reason: "user", revisionUploaded: 4, sizeBytes: 1024 },
  "profile.edited": { fields: ["notes", "proxy"] },
  "profile.exported": { kind: "cookies" },
  "lock.takeover_requested": { previousHolder: "laptop" },
  "sync.resolved": { kept: "server" },
  "member.role_changed": { targetUser: "u2", oldRole: "member", newRole: "admin" },
  "token.created": { tokenName: "worker-desktop" },
};

describe("activity log", () => {
  let dir: string;
  let db: Db;
  let clock: Date;
  let state: TeamState;
  let user: { id: string; email: string };
  let server: FakeEventServer;
  let keyring: TeamKeyring;
  let log: ActivityLog;
  const groupKey = generateGroupKey();

  function status(): TeamStatus {
    return {
      state,
      serverUrl: "https://team.test",
      user,
      role: "admin",
      machine: { id: "machine-laptop", name: "laptop", fingerprint: "AAAA", approved: true },
      lastContactAt: null,
    };
  }

  function tick(seconds: number): void {
    clock = new Date(clock.getTime() + seconds * 1000);
  }

  function launched(name: string): LocalActivityEvent {
    return { action: "profile.launched", actor: activityActor("ui"), profileId: `p-${name}`, groupId: GROUP, profileName: name, detail: {} };
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "activity-log-"));
    db = openDatabase(join(dir, "app.db"));
    clock = new Date("2026-11-23T10:00:00.000Z");
    state = "online";
    user = { id: "user-1", email: "owner@example.com" };
    server = fakeEventServer(() => ({ userId: user.id, machineId: "machine-laptop" }));
    keyring = createTeamKeyring({
      http: server.http as TeamHttp,
      db,
      machineKey: async () => null,
      machineId: () => "machine-laptop",
    });
    keyring.install(GROUP, 1, groupKey);
    log = createActivityLog({ db, http: server.http, keyring, account: { status, machineId: () => "machine-laptop" }, now: () => clock });
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("R301: sends each action of the 2.11 table once with user, token, via, machine, time and a sealed name", async () => {
    const vias = ["ui", "local-api", "mcp", "agent-token", "warmup", "bulk"] as const;
    ACTIVITY_ACTIONS.forEach((action, index) => {
      const via = vias[index % vias.length]!;
      log.record({
        action,
        actor: activityActor(via),
        profileId: "p1",
        groupId: GROUP,
        profileName: "Shop secret name",
        detail: SAMPLE_DETAIL[action] ?? { machine: "laptop" },
      });
      tick(1);
    });

    await log.flush();

    expect(server.stored.size).toBe(ACTIVITY_ACTIONS.length);
    expect(server.posts.flat()).toHaveLength(ACTIVITY_ACTIONS.length);
    expect(JSON.stringify(server.posts)).not.toContain("Shop secret name");
    ACTIVITY_ACTIONS.forEach((action, index) => {
      const sent = [...server.stored.values()].find((entry) => entry.event.action === action)!;
      const via = vias[index % vias.length]!;
      expect(sent.userId).toBe("user-1");
      expect(sent.machineId).toBe("machine-laptop");
      expect(sent.event.via).toBe(via);
      expect(sent.event.actorTokenId).toBe(via === "agent-token" ? "tok-1" : null);
      expect(sent.event.at).toBe(new Date(Date.parse("2026-11-23T10:00:00.000Z") + index * 1000).toISOString());
      expect(decryptName(groupKey, GROUP, sent.event.nameCt!)).toBe("Shop secret name");
      expect(Object.keys(sent.event).sort()).toEqual(
        ["action", "actorTokenId", "at", "detail", "groupId", "id", "nameCt", "profileId", "via"].sort(),
      );
    });
    const tokenEvent = [...server.stored.values()].find((entry) => entry.event.via === "agent-token")!;
    expect(tokenEvent.event.detail.actorTokenName).toBe("worker-desktop");
  });

  it("R301: keeps the user and the machine of each event in the outbox", () => {
    log.record(launched("Shop 1"));
    const [row] = new ActivityOutbox(db).pending(10);
    expect(row).toMatchObject({ actorUserId: "user-1", machineId: "machine-laptop", via: "ui", at: clock.toISOString() });
  });

  it("commits an event only with the local change it records", () => {
    const change = db.transaction(() => {
      log.recordInTx(launched("Shop 1"));
      throw new Error("the launch failed");
    });
    expect(change).toThrow("the launch failed");
    expect(new ActivityOutbox(db).pending(10)).toEqual([]);
  });

  it("refuses a profile.edited detail that carries values", () => {
    expect(() =>
      log.record({ action: "profile.edited", actor: activityActor("ui"), profileId: "p1", groupId: GROUP, detail: { proxyPassword: "x" } }),
    ).toThrow(/fields: string\[\]/);
    expect(new ActivityOutbox(db).pending(10)).toEqual([]);
  });

  it("R302: sends offline events once each, with their own time, after the core comes back", async () => {
    state = "offline";
    log.record(launched("Shop 1"));
    tick(300);
    log.record(launched("Shop 2"));
    await log.flush();
    expect(server.posts).toEqual([]);

    state = "online";
    server.mode = "down";
    await expect(log.flush()).rejects.toBeInstanceOf(TeamUnreachableError);
    expect(new ActivityOutbox(db).pending(10)).toHaveLength(2);

    server.mode = "up";
    tick(3600);
    await log.flush();
    await log.flush();
    expect(server.posts).toHaveLength(1);
    expect([...server.stored.values()].map((entry) => entry.event.at)).toEqual([
      "2026-11-23T10:00:00.000Z",
      "2026-11-23T10:05:00.000Z",
    ]);
    expect(new ActivityOutbox(db).pending(10)).toEqual([]);
  });

  it("R302: a resend after a lost answer stays one event per id", async () => {
    log.record(launched("Shop 1"));
    server.mode = "lose-answer";
    await expect(log.flush()).rejects.toBeInstanceOf(TeamUnreachableError);
    expect(new ActivityOutbox(db).pending(10)).toHaveLength(1);

    server.mode = "up";
    await log.flush();
    expect(server.posts).toHaveLength(2);
    expect(server.stored.size).toBe(1);
    expect(server.duplicates).toBe(1);
    expect(new ActivityOutbox(db).pending(10)).toEqual([]);
  });

  it("keeps an event whose group key has not arrived and sends the rest", async () => {
    log.record({ ...launched("Other group"), groupId: "g-missing" });
    log.record(launched("Shop 1"));
    await log.flush();
    expect([...server.stored.values()].map((entry) => entry.event.groupId)).toEqual([GROUP]);

    keyring.install("g-missing", 1, generateGroupKey());
    await log.flush();
    expect(server.stored.size).toBe(2);
  });

  it("sends at most 100 events per request", async () => {
    for (let index = 0; index < 250; index += 1) log.record(launched(`Shop ${index}`));
    await log.flush();
    expect(server.posts.map((batch) => batch.length)).toEqual([100, 100, 50]);
    expect(server.stored.size).toBe(250);
  });

  it("holds the events of another user until that user signs in again", async () => {
    log.record(launched("Shop 1"));
    user = { id: "user-2", email: "member@example.com" };
    await log.flush();
    expect(server.posts).toEqual([]);

    user = { id: "user-1", email: "owner@example.com" };
    await log.flush();
    expect(server.stored.size).toBe(1);
  });

  it("runs one flush at a time", async () => {
    log.record(launched("Shop 1"));
    await Promise.all([log.flush(), log.flush()]);
    expect(server.posts).toHaveLength(1);
  });
});
