// The scheduled jobs of spec 2.2 (D15) and R303: log retention deletes events
// older than 365 days, and two replicas that tick at once run each job once
// per interval.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTeamServer, type TeamServer } from "../../src/app.ts";
import type { ServerConfig } from "../../src/config.ts";
import { freshTeamConfig } from "../support/testStack.ts";
import { addGroup, addUser, TestClock } from "../profiles/teamFixture.ts";

const DAY_MS = 86_400_000;
const INTERVAL_MS = 10 * 60_000;
const clock = new TestClock();
let config: ServerConfig;
let first: TeamServer;
let second: TeamServer;
let userId: string;
const machineId = randomUUID();

beforeAll(async () => {
  config = await freshTeamConfig();
  first = await buildTeamServer(config, { now: clock.now, schedulerIntervalMs: INTERVAL_MS });
  second = await buildTeamServer(config, { now: clock.now, schedulerIntervalMs: INTERVAL_MS });
  await addGroup(first.ctx.db, "g1", true);
  userId = await addUser(first.ctx.db, "owner");
});

afterAll(async () => {
  await first?.close();
  await second?.close();
});

function daysAgo(days: number): Date {
  return new Date(clock.now().getTime() - days * DAY_MS);
}

async function addProfile(id: string, deletedAt: Date | null = null): Promise<void> {
  await first.ctx.db.query(
    `INSERT INTO profiles (id, group_id, record_ct, key_version, created_by, created_at, deleted_at)
     VALUES ($1, 'g1', 'ct', 1, $2, $3, $4)`,
    [id, userId, daysAgo(60), deletedAt],
  );
}

// Puts a real object and its revision row; answers the object key.
async function addRevision(profileId: string, rev: number, state: "pending" | "committed", createdAt: Date) {
  const key = `revisions/${profileId}/${rev}-${randomUUID()}`;
  const bytes = randomBytes(16);
  const put = await fetch(await first.ctx.store.presignPut(key, bytes.length), { method: "PUT", body: bytes });
  expect(put.status).toBe(200);
  await first.ctx.db.query(
    `INSERT INTO profile_revisions (profile_id, rev, parent_rev, object_key, size_bytes, sha256, key_version,
       machine_id, user_id, state, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8, $9, $10)`,
    [profileId, rev, rev === 1 ? null : rev - 1, key, bytes.length, "0".repeat(64), machineId, userId, state, createdAt],
  );
  if (state === "committed") await first.ctx.db.query("UPDATE profiles SET head_rev = GREATEST(head_rev, $2) WHERE id = $1", [profileId, rev]);
  return key;
}

async function addEvent(receivedAt: Date): Promise<string> {
  const id = randomUUID();
  await first.ctx.db.query(
    `INSERT INTO activity_events (id, at, received_at, actor_user_id, via, action) VALUES ($1, $2, $2, $3, 'ui', 'profile.launched')`,
    [id, receivedAt, userId],
  );
  return id;
}

async function revs(profileId: string): Promise<number[]> {
  const rows = await first.ctx.db.query<{ rev: number }>("SELECT rev FROM profile_revisions WHERE profile_id = $1 ORDER BY rev", [profileId]);
  return rows.map((row) => row.rev);
}

describe("scheduled jobs on two replicas", () => {
  it("runs every job once per interval when both replicas tick at once, and each job does its rule", async () => {
    await addProfile("pruned");
    const prunedKeys: string[] = [];
    for (let rev = 1; rev <= 12; rev += 1) prunedKeys.push(await addRevision("pruned", rev, "committed", daysAgo(13 - rev)));

    await addProfile("uploads");
    await addRevision("uploads", 1, "committed", daysAgo(3));
    const stalePending = await addRevision("uploads", 2, "pending", new Date(clock.now().getTime() - 25 * 3_600_000));
    await addRevision("uploads", 3, "pending", new Date(clock.now().getTime() - 2 * 3_600_000));

    await addProfile("purged", daysAgo(31));
    const purgedKey = await addRevision("purged", 1, "committed", daysAgo(40));
    await addProfile("recent-delete", daysAgo(29));

    const oldEvent = await addEvent(daysAgo(366));
    const keptEvent = await addEvent(daysAgo(364));

    const [a, b] = await Promise.all([first.scheduler.runOnce(), second.scheduler.runOnce()]);
    const jobs = ["revision-pruning", "upload-cleanup", "log-retention", "profile-purge"];
    expect([...a, ...b].sort()).toEqual([...jobs].sort());
    expect(a.filter((job) => b.includes(job))).toEqual([]);

    expect(await revs("pruned")).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(await first.ctx.store.head(prunedKeys[0]!)).toBeNull();
    expect(await first.ctx.store.head(prunedKeys[1]!)).toBeNull();
    expect(await first.ctx.store.head(prunedKeys[2]!)).not.toBeNull();

    expect(await revs("uploads")).toEqual([1, 3]);
    expect(await first.ctx.store.head(stalePending)).toBeNull();

    const profiles = await first.ctx.db.query<{ id: string }>("SELECT id FROM profiles ORDER BY id");
    expect(profiles.map((row) => row.id)).toEqual(["pruned", "recent-delete", "uploads"]);
    expect(await first.ctx.store.head(purgedKey)).toBeNull();

    const events = await first.ctx.db.query<{ id: string }>("SELECT id FROM activity_events");
    expect(events.map((row) => row.id)).toEqual([keptEvent]);
    expect(events.map((row) => row.id)).not.toContain(oldEvent);

    // The same interval: no replica runs a job again.
    const [c, d] = await Promise.all([first.scheduler.runOnce(), second.scheduler.runOnce()]);
    expect([...c, ...d]).toEqual([]);

    // The next interval: each job runs once again, on one replica.
    clock.advance(INTERVAL_MS / 1000);
    const [e, f] = await Promise.all([first.scheduler.runOnce(), second.scheduler.runOnce()]);
    expect([...e, ...f].sort()).toEqual([...jobs].sort());
    const runs = await first.ctx.db.query<{ job: string }>("SELECT job FROM scheduler_runs ORDER BY job");
    expect(runs.map((row) => row.job)).toEqual([...jobs].sort());
  });
});
