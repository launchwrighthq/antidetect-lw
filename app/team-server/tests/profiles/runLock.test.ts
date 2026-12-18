// The run lock against PostgreSQL and MinIO (spec 2.7, 2.9, 2.12, 3.3):
// R205 (server side), R207, R208 (server side), R402, R403 and the fence case.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestServer, freshTeamConfig, type TestServer } from "../support/testStack.ts";
import { addGroup, addMember, call, grant, secondMachine, TestClock, type Member } from "./teamFixture.ts";
import { acquire, commit, createProfile, putArchive, startRevision, upload } from "./profileSteps.ts";

const clock = new TestClock();
let server: TestServer;
let admin: Member;
let alice: Member;
let aliceLaptop: Member;
let bob: Member;

beforeAll(async () => {
  server = await buildTestServer(await freshTeamConfig(), { now: clock.now });
  const db = server.ctx.db;
  await addGroup(db, "g1", true);
  admin = await addMember(db, "admin", clock.now());
  alice = await addMember(db, "member", clock.now(), "alice");
  aliceLaptop = await secondMachine(db, alice, clock.now(), "alice-laptop");
  bob = await addMember(db, "member", clock.now(), "bob");
  await grant(db, "g1", alice.userId, "member");
  await grant(db, "g1", bob.userId, "member");
});

afterAll(async () => {
  await server?.close();
});

async function sharedProfile(): Promise<string> {
  const id = await createProfile(server.url, alice, "g1");
  const first = await upload(server.url, alice, id, 0, 0);
  expect(first.result.status, JSON.stringify(first.result.body)).toBe(200);
  expect(first.result.body).toEqual({ headRev: 1 });
  return id;
}

describe("acquire and the lease (R205 server side)", () => {
  it("refuses a second machine while the lease runs and gives the lock 150 s after the last heartbeat", async () => {
    const id = await sharedProfile();
    const held = await acquire(server.url, alice, id);
    expect(held.status).toBe(200);
    clock.advance(100);
    const beat = await call(server.url, alice, "POST", `/v1/profiles/${id}/lock/heartbeat`, { fence: held.body.fence });
    expect(beat.status).toBe(200);
    expect(beat.body).toEqual({ expiresAt: new Date(clock.now().getTime() + 150_000).toISOString(), stopRequested: false });

    clock.advance(149);
    const refused = await acquire(server.url, bob, id);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "locked_elsewhere", machineName: alice.machineName, userName: alice.email });
    expect(typeof (refused.body as Record<string, unknown>).since).toBe("string");

    clock.advance(2);
    const listed = await call<{ profiles: { id: string; lock: { stale: boolean } | null }[] }>(server.url, bob, "GET", "/v1/profiles");
    expect(listed.body.profiles.find((profile) => profile.id === id)?.lock?.stale).toBe(true);
    const late = await call(server.url, alice, "POST", `/v1/profiles/${id}/lock/heartbeat`, { fence: held.body.fence });
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: "stale_fence" });
    const taken = await acquire(server.url, bob, id);
    expect(taken.status).toBe(200);
    expect(taken.body.fence).toBeGreaterThan(held.body.fence);
  });

  it("gives the same machine a new fence on a crash recovery, so the crashed session cannot commit", async () => {
    const id = await sharedProfile();
    const crashed = await acquire(server.url, alice, id);
    const { started, bytes } = await startRevision(server.url, alice, id, 1, crashed.body.fence);
    await putArchive(started.body.uploadUrl, bytes);
    const recovered = await acquire(server.url, alice, id);
    expect(recovered.status).toBe(200);
    expect(recovered.body.fence).toBe(crashed.body.fence + 1);
    const old = await commit(server.url, alice, id, started.body.rev, crashed.body.fence);
    expect(old.status).toBe(409);
    expect(old.body).toMatchObject({ code: "stale_fence" });
  });

  it("refuses a commit with an old fence after another machine acquired (spec 3.3 fence)", async () => {
    const id = await sharedProfile();
    const first = await acquire(server.url, alice, id);
    clock.advance(151);
    const second = await acquire(server.url, bob, id);
    expect(second.status).toBe(200);
    const stale = await upload(server.url, alice, id, 1, first.body.fence);
    expect(stale.result.status).toBe(409);
    expect(stale.result.body).toMatchObject({ code: "stale_fence" });
  });

  it("releases only with the holder's fence", async () => {
    const id = await sharedProfile();
    const held = await acquire(server.url, alice, id);
    const wrong = await call(server.url, alice, "DELETE", `/v1/profiles/${id}/lock`, { fence: held.body.fence + 5 });
    expect(wrong.status).toBe(409);
    const released = await call(server.url, alice, "DELETE", `/v1/profiles/${id}/lock`, { fence: held.body.fence });
    expect(released.status).toBe(204);
    expect((await acquire(server.url, bob, id)).status).toBe(200);
  });
});

describe("takeover (R207)", () => {
  it("asks a live holder to stop through its heartbeat", async () => {
    const id = await sharedProfile();
    const held = await acquire(server.url, bob, id);
    const notOwn = await call(server.url, alice, "POST", `/v1/profiles/${id}/lock/takeover`, { force: false });
    expect(notOwn.status).toBe(403);
    expect(notOwn.body).toMatchObject({ code: "forbidden_role", action: "lock.takeover", role: "member" });
    const asked = await call(server.url, admin, "POST", `/v1/profiles/${id}/lock/takeover`, { force: false });
    expect(asked.status).toBe(202);
    const beat = await call(server.url, bob, "POST", `/v1/profiles/${id}/lock/heartbeat`, { fence: held.body.fence });
    expect(beat.body).toMatchObject({ stopRequested: true });
  });

  it("lets a member take over a live lock of their own on another machine", async () => {
    const id = await sharedProfile();
    await acquire(server.url, alice, id);
    const asked = await call(server.url, aliceLaptop, "POST", `/v1/profiles/${id}/lock/takeover`, { force: false });
    expect(asked.status).toBe(202);
  });

  it("forces only a stale lock, and the old holder's later commit is stale_parent", async () => {
    const id = await sharedProfile();
    const old = await acquire(server.url, alice, id);
    const { started, bytes } = await startRevision(server.url, alice, id, 1, old.body.fence);
    await putArchive(started.body.uploadUrl, bytes);

    const early = await call(server.url, admin, "POST", `/v1/profiles/${id}/lock/takeover`, { force: true });
    expect(early.status).toBe(409);
    expect(early.body).toMatchObject({ code: "locked_elsewhere" });

    clock.advance(151);
    const notOwn = await call(server.url, bob, "POST", `/v1/profiles/${id}/lock/takeover`, { force: true });
    expect(notOwn.status).toBe(403);
    const forced = await call<{ fence: number }>(server.url, admin, "POST", `/v1/profiles/${id}/lock/takeover`, { force: true });
    expect(forced.status).toBe(200);
    const fresh = await upload(server.url, admin, id, 1, forced.body.fence);
    expect(fresh.result.body).toEqual({ headRev: fresh.rev });

    const late = await commit(server.url, alice, id, started.body.rev, old.body.fence);
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: "stale_parent", headRev: fresh.rev });
  });
});

describe("revisions (R208 server side)", () => {
  it("accepts one of two uploads on the same parent and answers stale_parent to the other", async () => {
    const id = await sharedProfile();
    const a = await startRevision(server.url, alice, id, 1, 0);
    const b = await startRevision(server.url, bob, id, 1, 0);
    await putArchive(a.started.body.uploadUrl, a.bytes);
    await putArchive(b.started.body.uploadUrl, b.bytes);
    expect((await commit(server.url, alice, id, a.started.body.rev, 0)).status).toBe(200);
    const second = await commit(server.url, bob, id, b.started.body.rev, 0);
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ code: "stale_parent", headRev: a.started.body.rev });
    const again = await startRevision(server.url, bob, id, 1, 0);
    expect(again.started.body).toMatchObject({ code: "stale_parent" });
  });

  it("refuses a commit before the archive is in the store, and serves the bytes after", async () => {
    const id = await createProfile(server.url, alice, "g1");
    const { started, bytes } = await startRevision(server.url, alice, id, 0, 0);
    const early = await commit(server.url, alice, id, started.body.rev, 0);
    expect(early.status).toBe(404);
    await putArchive(started.body.uploadUrl, bytes);
    expect((await commit(server.url, alice, id, started.body.rev, 0)).body).toEqual({ headRev: started.body.rev });
    const retried = await commit(server.url, alice, id, started.body.rev, 0);
    expect(retried.body).toEqual({ headRev: started.body.rev });

    const link = await call<{ url: string; sizeBytes: number }>(
      server.url, bob, "GET", `/v1/profiles/${id}/revisions/${started.body.rev}/download`,
    );
    expect(link.status).toBe(200);
    const fetched = new Uint8Array(await (await fetch(link.body.url)).arrayBuffer());
    expect(Buffer.from(fetched).equals(bytes)).toBe(true);
    const list = await call<{ rev: number; machineName: string }[]>(server.url, bob, "GET", `/v1/profiles/${id}/revisions`);
    expect(list.body).toEqual([expect.objectContaining({ rev: started.body.rev, machineName: alice.machineName })]);
  });

  it("answers record_changed to an edit on an old record version", async () => {
    const id = await createProfile(server.url, alice, "g1");
    const path = `/v1/profiles/${id}/record`;
    const first = await call(server.url, alice, "PATCH", path, { recordCt: "ct-2", expectedRecordVersion: 1, keyVersion: 1 });
    expect(first.body).toEqual({ recordVersion: 2 });
    const second = await call(server.url, bob, "PATCH", path, { recordCt: "ct-3", expectedRecordVersion: 1, keyVersion: 1 });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ code: "record_changed", recordVersion: 2 });
  });
});

describe("checkout (R402, R403)", () => {
  it("refuses a checkout longer than 7 days or shorter than 1", async () => {
    const id = await sharedProfile();
    for (const days of [8, 0, 2.5]) {
      const refused = await acquire(server.url, alice, id, { kind: "checkout", days });
      expect(refused.status).toBe(422);
      expect(refused.body).toMatchObject({ code: "checkout_too_long" });
    }
    const week = await acquire(server.url, alice, id, { kind: "checkout", days: 7 });
    expect(week.status).toBe(200);
    expect(week.body.expiresAt).toBe(new Date(clock.now().getTime() + 7 * 86_400_000).toISOString());
  });

  it("locks a checkout elsewhere until its end, and an admin cancel makes the holder's commit stale_fence", async () => {
    const id = await sharedProfile();
    const out = await acquire(server.url, alice, id, { kind: "checkout", days: 3 });
    expect(out.status).toBe(200);
    clock.advance(2 * 86_400);
    const elsewhere = await acquire(server.url, bob, id);
    expect(elsewhere.status).toBe(409);
    expect(elsewhere.body).toMatchObject({ code: "locked_elsewhere", kind: "checkout" });

    const memberCancel = await call(server.url, bob, "DELETE", `/v1/profiles/${id}/checkout`);
    expect(memberCancel.status).toBe(403);
    expect((await call(server.url, admin, "DELETE", `/v1/profiles/${id}/checkout`)).status).toBe(204);
    const late = await upload(server.url, alice, id, 1, out.body.fence);
    expect(late.result.status).toBe(409);
    expect(late.result.body).toMatchObject({ code: "stale_fence" });
    expect((await acquire(server.url, bob, id)).status).toBe(200);
  });

  it("checks in with an upload and a release", async () => {
    const id = await sharedProfile();
    const out = await acquire(server.url, alice, id, { kind: "checkout", days: 1 });
    const checkedIn = await upload(server.url, alice, id, 1, out.body.fence);
    expect(checkedIn.result.status).toBe(200);
    expect((await call(server.url, alice, "DELETE", `/v1/profiles/${id}/lock`, { fence: out.body.fence })).status).toBe(204);
    expect((await acquire(server.url, bob, id)).status).toBe(200);
  });
});
