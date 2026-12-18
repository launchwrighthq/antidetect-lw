// The activity log routes (spec 2.11): R303 (no route changes an event),
// R305 (a member or viewer reads only events of their groups), the idempotent
// resend and the filters.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ListEventsResponse, TeamEventIn } from "@antidetect/contracts";
import { buildTestServer, freshTeamConfig, type TestServer } from "../support/testStack.ts";
import { insertServerEvents } from "../../src/events/eventStore.ts";
import { decodeCursor, listEvents } from "../../src/events/eventQuery.ts";
import { addGroup, addMember, call, grant, TestClock, type Member } from "../profiles/teamFixture.ts";

const clock = new TestClock();
let server: TestServer;
let admin: Member;
let member: Member;
let viewer: Member;
let outsider: Member;

function event(fields: Partial<TeamEventIn> = {}): TeamEventIn {
  return {
    id: randomUUID(),
    at: clock.now().toISOString(),
    actorTokenId: null,
    via: "ui",
    action: "profile.launched",
    profileId: "p1",
    groupId: "g1",
    nameCt: "ct-name",
    detail: { display: "hidden" },
    ...fields,
  };
}

beforeAll(async () => {
  server = await buildTestServer(await freshTeamConfig(), { now: clock.now });
  const db = server.ctx.db;
  await addGroup(db, "g1", true);
  await addGroup(db, "g2");
  admin = await addMember(db, "admin", clock.now());
  member = await addMember(db, "member", clock.now());
  viewer = await addMember(db, "viewer", clock.now());
  outsider = await addMember(db, "member", clock.now(), "outsider");
  await grant(db, "g1", member.userId, "member");
  await grant(db, "g1", viewer.userId, "viewer");
  await grant(db, "g2", outsider.userId, "member");
});

afterAll(async () => {
  await server?.close();
});

describe("POST /v1/events", () => {
  it("stores a batch once, with the session's actor and machine and the server's received time", async () => {
    const batch = [event({ at: "2026-11-20T08:00:00.000Z" }), event({ action: "profile.stopped", detail: { reason: "user" } })];
    const first = await call(server.url, member, "POST", "/v1/events", { events: batch });
    expect(first.body).toEqual({ accepted: 2, duplicates: 0 });
    clock.advance(30);
    const again = await call(server.url, member, "POST", "/v1/events", { events: batch });
    expect(again.body).toEqual({ accepted: 0, duplicates: 2 });

    const [row] = await server.ctx.db.query<{ at: Date; receivedAt: Date; actor: string; machine: string }>(
      `SELECT at, received_at AS "receivedAt", actor_user_id AS actor, machine_id AS machine FROM activity_events WHERE id = $1`,
      [batch[0]!.id],
    );
    expect(row?.at.toISOString()).toBe("2026-11-20T08:00:00.000Z");
    expect(row?.receivedAt.toISOString()).toBe(new Date(clock.now().getTime() - 30_000).toISOString());
    expect(row?.actor).toBe(member.userId);
    expect(row?.machine).toBe(member.machineId);
  });

  it("refuses an event for a group the sender has no grant to", async () => {
    const refused = await call(server.url, member, "POST", "/v1/events", { events: [event({ groupId: "g2" })] });
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: "forbidden_role" });
  });

  it("refuses an unknown action and a bad id", async () => {
    expect((await call(server.url, member, "POST", "/v1/events", { events: [{ ...event(), action: "profile.hacked" }] })).status).toBe(400);
    expect((await call(server.url, member, "POST", "/v1/events", { events: [{ ...event(), id: "nope" }] })).status).toBe(400);
  });
});

describe("no route changes or deletes an event (R303)", () => {
  it("registers only POST and GET on the event paths", () => {
    for (const url of ["/v1/events", "/v1/events/:id"]) {
      for (const method of ["PUT", "PATCH", "DELETE"] as const) {
        expect(server.app.hasRoute({ method, url }), `${method} ${url}`).toBe(false);
      }
    }
    expect(server.app.hasRoute({ method: "POST", url: "/v1/events" })).toBe(true);
    expect(server.app.hasRoute({ method: "GET", url: "/v1/events" })).toBe(true);
    const routes = server.app.printRoutes({ commonPrefix: false });
    const eventLines = routes.split("\n").filter((line) => line.includes("events"));
    expect(eventLines.join("\n")).not.toMatch(/PUT|PATCH|DELETE/);
  });
});

describe("GET /v1/events (R305, filters)", () => {
  it("limits a member and a viewer to their groups; owner and admin read every event", async () => {
    const g1 = event({ groupId: "g1", action: "profile.edited" });
    const g2 = event({ groupId: "g2", profileId: "p2", action: "profile.edited" });
    expect((await call(server.url, member, "POST", "/v1/events", { events: [g1] })).status).toBe(200);
    expect((await call(server.url, outsider, "POST", "/v1/events", { events: [g2] })).status).toBe(200);
    await insertServerEvents(server.ctx.db, [{ action: "member.invited", actorUserId: admin.userId, machineId: admin.machineId }], clock.now());

    const ids = async (who: Member) =>
      (await call<ListEventsResponse>(server.url, who, "GET", "/v1/events?action=profile.edited")).body.events.map((e) => e.id);
    expect(await ids(member)).toEqual([g1.id]);
    expect(await ids(viewer)).toEqual([g1.id]);
    expect(await ids(outsider)).toEqual([g2.id]);
    expect(new Set(await ids(admin))).toEqual(new Set([g1.id, g2.id]));

    const invites = async (who: Member) =>
      (await call<ListEventsResponse>(server.url, who, "GET", "/v1/events?action=member.invited")).body.events.length;
    expect(await invites(admin)).toBe(1);
    expect(await invites(member)).toBe(0);
    expect(await invites(viewer)).toBe(0);
  });

  it("filters by profile, user, machine, action and time, newest first, with names joined", async () => {
    const early = event({ profileId: "pf", action: "profile.exported", at: "2026-11-01T00:00:00.000Z", detail: { kind: "cookies" } });
    const late = event({ profileId: "pf", action: "profile.exported", at: "2026-11-10T00:00:00.000Z", detail: { kind: "backup" } });
    await call(server.url, admin, "POST", "/v1/events", { events: [early, late] });
    const get = async (query: string) =>
      (await call<ListEventsResponse>(server.url, admin, "GET", `/v1/events?${query}`)).body.events.map((e) => e.id);
    expect(await get("profile=pf")).toEqual([late.id, early.id]);
    expect(await get("profile=pf&from=2026-11-05T00:00:00.000Z")).toEqual([late.id]);
    expect(await get("profile=pf&to=2026-11-05T00:00:00.000Z")).toEqual([early.id]);
    expect(await get(`profile=pf&user=${admin.userId}&machine=${admin.machineId}`)).toEqual([late.id, early.id]);
    expect(await get(`profile=pf&user=${member.userId}`)).toEqual([]);
    const listed = await call<ListEventsResponse>(server.url, admin, "GET", "/v1/events?profile=pf");
    expect(listed.body.events[0]).toMatchObject({
      actorEmail: admin.email,
      machineName: admin.machineName,
      via: "ui",
      detail: { kind: "backup" },
      nameCt: "ct-name",
    });
    expect((await call(server.url, admin, "GET", "/v1/events?cursor=garbage")).status).toBe(400);
    expect((await call(server.url, admin, "GET", "/v1/events?from=yesterday")).status).toBe(400);
  });

  it("pages with a keyset cursor and never repeats or skips an event", async () => {
    const batch = Array.from({ length: 7 }, (_, index) =>
      event({ profileId: "paged", at: `2026-11-1${index}T00:00:00.000Z`, action: "profile.launched" }),
    );
    await call(server.url, admin, "POST", "/v1/events", { events: batch });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: ListEventsResponse = await listEvents(server.ctx.db, {
        groups: "all",
        profile: "paged",
        cursor: cursor === null ? null : decodeCursor(cursor),
        limit: 3,
      });
      seen.push(...page.events.map((e) => e.id));
      cursor = page.cursor;
    } while (cursor !== null);
    expect(seen).toEqual([...batch].reverse().map((e) => e.id));
  });
});
