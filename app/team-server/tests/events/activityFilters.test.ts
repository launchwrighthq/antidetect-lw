// R304: the user and machine filters of the Activity screen match on the real
// server. The UI builds its options and its query from the event views of the
// core, the core reads GET /v1/events, and the server compares ids.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ListEventsQuery, TeamEventIn } from "@antidetect/contracts";
import { createActivityQuery, type ActivityQuery } from "../../../core/src/team/activityQuery.ts";
import { activityQuery, machineOptions, NO_FILTERS, userOptions } from "../../../ui/src/screens/team/activityFilters.ts";
import { buildTestServer, freshTeamConfig, type TestServer } from "../support/testStack.ts";
import { addGroup, addMember, call, grant, secondMachine, TestClock, type Member } from "../profiles/teamFixture.ts";

const clock = new TestClock();
let server: TestServer;
let admin: Member;
let anna: Member;
let annaLaptop: Member;
let core: ActivityQuery;

function launched(): TeamEventIn {
  return {
    id: randomUUID(),
    at: clock.now().toISOString(),
    actorTokenId: null,
    via: "ui",
    action: "profile.launched",
    profileId: "p1",
    groupId: "g1",
    nameCt: null,
    detail: {},
  };
}

async function post(member: Member, count: number): Promise<void> {
  const answer = await call(server.url, member, "POST", "/v1/events", { events: Array.from({ length: count }, launched) });
  expect(answer.status).toBe(200);
}

beforeAll(async () => {
  server = await buildTestServer(await freshTeamConfig(), { now: clock.now });
  const db = server.ctx.db;
  await addGroup(db, "g1", true);
  admin = await addMember(db, "admin", clock.now());
  anna = await addMember(db, "member", clock.now(), "anna");
  annaLaptop = await secondMachine(db, anna, clock.now(), "anna-laptop");
  await grant(db, "g1", anna.userId, "member");
  await post(admin, 1);
  await post(anna, 2);
  await post(annaLaptop, 3);
  core = createActivityQuery({
    http: {
      async request<T>(method: string, path: string): Promise<T> {
        const answer = await call<T>(server.url, admin, method, path);
        if (answer.status !== 200) throw new Error(`${method} ${path} answered ${answer.status}`);
        return answer.body;
      },
    },
    keyring: { keysOf: () => [] },
    account: { subject: () => ({ role: "admin", grants: {} }) },
  });
});

afterAll(async () => {
  await server?.close();
});

const list = async (filters: Partial<typeof NO_FILTERS>) =>
  (await core.list(activityQuery({ ...NO_FILTERS, ...filters }) as ListEventsQuery)).events;

describe("Activity filters against the server (R304)", () => {
  it("filters by the user that the select shows", async () => {
    const all = await list({});
    expect(all).toHaveLength(6);
    const option = userOptions(all, "", new Map(), []).find((entry) => entry.label === anna.email)!;
    const filtered = await list({ user: option.value });
    expect(filtered).toHaveLength(5);
    expect(new Set(filtered.map((event) => event.user))).toEqual(new Set([anna.email]));
  });

  it("filters by the machine that the select shows, and by both", async () => {
    const all = await list({});
    const option = machineOptions(all, "", new Map(), []).find((entry) => entry.label === "anna-laptop")!;
    const filtered = await list({ machine: option.value });
    expect(filtered).toHaveLength(3);
    expect(new Set(filtered.map((event) => event.machineName))).toEqual(new Set(["anna-laptop"]));
    const user = userOptions(all, "", new Map(), []).find((entry) => entry.label === admin.email)!;
    expect(await list({ user: user.value, machine: option.value })).toEqual([]);
  });
});
