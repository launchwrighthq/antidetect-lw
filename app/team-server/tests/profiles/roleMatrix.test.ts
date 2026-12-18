// R104: the profile, lock and activity rows of the spec 2.5 table, per role,
// against the server. A refusal is 403 forbidden_role with the action and the
// role. Export is a core action with no server route.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TeamRole } from "@antidetect/contracts";
import { buildTestServer, freshTeamConfig, type TestServer } from "../support/testStack.ts";
import { addGroup, addMember, call, grant, secondMachine, TestClock, type Member } from "./teamFixture.ts";
import { acquire, createProfile, upload } from "./profileSteps.ts";

const clock = new TestClock();
let server: TestServer;
const who: Record<string, Member> = {};
const ROLES = ["owner", "admin", "member", "viewer", "outsider"] as const;
type Who = (typeof ROLES)[number];

beforeAll(async () => {
  server = await buildTestServer(await freshTeamConfig(), { now: clock.now });
  const db = server.ctx.db;
  await addGroup(db, "g1", true);
  await addGroup(db, "g2");
  for (const name of ROLES) {
    const role: TeamRole = name === "outsider" ? "member" : name;
    who[name] = await addMember(db, role, clock.now(), name);
  }
  await grant(db, "g1", who.member!.userId, "member");
  await grant(db, "g1", who.viewer!.userId, "viewer");
  await grant(db, "g2", who.outsider!.userId, "member");
});

afterAll(async () => {
  await server?.close();
});

async function g1Profile(): Promise<string> {
  const id = await createProfile(server.url, who.owner!, "g1");
  expect((await upload(server.url, who.owner!, id, 0, 0)).result.status).toBe(200);
  return id;
}

function expectRow(results: Record<Who, { status: number; body: Record<string, unknown> }>, allowed: Who[], action: string) {
  for (const name of ROLES) {
    const result = results[name];
    if (allowed.includes(name)) {
      expect(result.status, `${name} ${action}: ${JSON.stringify(result.body)}`).toBeLessThan(300);
    } else {
      expect(result.status, `${name} ${action}`).toBe(403);
      expect(result.body.code).toBe("forbidden_role");
      // A user with no grant to the group is refused at the view check first.
      expect(name === "outsider" ? ["profile.view", action] : [action]).toContain(result.body.action);
    }
  }
}

async function each(step: (member: Member, name: Who) => Promise<{ status: number; body: Record<string, unknown> }>) {
  const results = {} as Record<Who, { status: number; body: Record<string, unknown> }>;
  for (const name of ROLES) results[name] = await step(who[name]!, name);
  return results;
}

describe("the 2.5 rows per role", () => {
  it("see profiles: all for owner and admin, granted groups for member and viewer", async () => {
    const id = await g1Profile();
    for (const name of ROLES) {
      const listed = await call<{ profiles: { id: string }[] }>(server.url, who[name]!, "GET", "/v1/profiles");
      expect(listed.body.profiles.some((profile) => profile.id === id), name).toBe(name !== "outsider");
    }
    expectRow(await each((member) => call(server.url, member, "GET", `/v1/profiles/${id}/revisions`)), ["owner", "admin", "member", "viewer"], "profile.view");
  });

  it("launch (take the run lock): owner, admin and member", async () => {
    const id = await g1Profile();
    const results = await each(async (member) => {
      const held = await acquire(server.url, member, id);
      if (held.status === 200) await call(server.url, member, "DELETE", `/v1/profiles/${id}/lock`, { fence: held.body.fence });
      return held as { status: number; body: Record<string, unknown> };
    });
    expect(results.viewer.body).toMatchObject({ role: "viewer" });
    expectRow(results, ["owner", "admin", "member"], "profile.launch");
  });

  it("edit settings: owner, admin and member", async () => {
    const id = await g1Profile();
    let version = 1;
    const results = await each(async (member) => {
      const edited = await call(server.url, member, "PATCH", `/v1/profiles/${id}/record`, {
        recordCt: "ct-edit",
        expectedRecordVersion: version,
        keyVersion: 1,
      });
      if (edited.status === 200) version += 1;
      return edited;
    });
    expectRow(results, ["owner", "admin", "member"], "profile.edit");
  });

  it("create a profile in a group: owner, admin and member", async () => {
    const results = await each((member) =>
      call(server.url, member, "POST", "/v1/profiles", { id: `c-${crypto.randomUUID()}`, groupId: "g1", recordCt: "ct", keyVersion: 1 }),
    );
    expectRow(results, ["owner", "admin", "member"], "profile.create");
  });

  it("delete a profile: owner and admin", async () => {
    const results = await each(async (member) => call(server.url, member, "DELETE", `/v1/profiles/${await g1Profile()}`));
    expectRow(results, ["owner", "admin"], "profile.delete");
  });

  it("restore an older revision (a new head): owner, admin and member", async () => {
    const id = await g1Profile();
    let head = 1;
    const results = await each(async (member) => {
      const restored = await upload(server.url, member, id, head, 0);
      if (restored.result.status === 200) head = restored.rev;
      return restored.result;
    });
    // A restore is an upload of a new head, so the server checks the launch row.
    expectRow(results, ["owner", "admin", "member"], "profile.launch");
  });

  it("take over a live lock: owner and admin any, member own locks only, viewer never", async () => {
    const id = await g1Profile();
    const holderMachine = await secondMachine(server.ctx.db, who.member!, clock.now(), "member-desk");
    expect((await acquire(server.url, holderMachine, id)).status).toBe(200);
    const results = await each((member) => call(server.url, member, "POST", `/v1/profiles/${id}/lock/takeover`, { force: false }));
    expectRow(results, ["owner", "admin", "member"], "lock.takeover");

    const other = await g1Profile();
    expect((await acquire(server.url, who.admin!, other)).status).toBe(200);
    const notOwn = await call(server.url, who.member!, "POST", `/v1/profiles/${other}/lock/takeover`, { force: false });
    expect(notOwn.status).toBe(403);
    expect(notOwn.body).toMatchObject({ code: "forbidden_role", action: "lock.takeover", role: "member" });
  });

  it("take a stale lock: owner and admin any, member own locks only", async () => {
    const id = await g1Profile();
    expect((await acquire(server.url, who.admin!, id)).status).toBe(200);
    clock.advance(151);
    const member = await call(server.url, who.member!, "POST", `/v1/profiles/${id}/lock/takeover`, { force: true });
    expect(member.body).toMatchObject({ code: "forbidden_role", action: "lock.take_stale" });
    const viewer = await call(server.url, who.viewer!, "POST", `/v1/profiles/${id}/lock/takeover`, { force: true });
    expect(viewer.body).toMatchObject({ code: "forbidden_role", action: "lock.take_stale" });
    const owner = await call(server.url, who.owner!, "POST", `/v1/profiles/${id}/lock/takeover`, { force: true });
    expect(owner.status).toBe(200);
  });

  it("a member granted group g2 gets 403 on a g1 archive download (key wrap check)", async () => {
    const id = await g1Profile();
    const refused = await call(server.url, who.outsider!, "GET", `/v1/profiles/${id}/revisions/1/download`);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: "forbidden_role" });
    const allowed = await call(server.url, who.viewer!, "GET", `/v1/profiles/${id}/revisions/1/download`);
    expect(allowed.status).toBe(200);
  });
});
