// R203: two replica processes on one database; 50 parallel acquires of one
// profile from 50 machines give exactly one winner (spec 3.3).
import { afterAll, beforeAll, expect, it } from "vitest";
import { openDb, type Db } from "../../src/db/pool.ts";
import { freshTeamConfig, startReplicas, type Replica } from "../support/testStack.ts";
import { addGroup, addMember, call, grant, type Member } from "./teamFixture.ts";
import { createProfile } from "./profileSteps.ts";

const ACQUIRES = 50;
let replicas: Replica[] = [];
let db: Db;

beforeAll(async () => {
  const config = await freshTeamConfig();
  replicas = await startReplicas(config, 2);
  db = openDb(config.databaseUrl);
});

afterAll(async () => {
  await Promise.all(replicas.map((replica) => replica.stop()));
  await db?.close();
});

it("lets exactly one of 50 parallel acquires on two replicas win", async () => {
  expect(new Set(replicas.map((replica) => replica.replicaId)).size).toBe(2);
  await addGroup(db, "g1", true);
  const now = new Date();
  const members: Member[] = [];
  for (let index = 0; index < ACQUIRES; index += 1) {
    const member = await addMember(db, "member", now, `m${index}`);
    await grant(db, "g1", member.userId, "member");
    members.push(member);
  }
  const profileId = await createProfile(replicas[0]!.url, members[0]!, "g1");

  const answers = await Promise.all(
    members.map((member, index) =>
      call(replicas[index % 2]!.url, member, "POST", `/v1/profiles/${profileId}/lock`, { kind: "run" }),
    ),
  );
  const winners = answers.filter((answer) => answer.status === 200);
  const losers = answers.filter((answer) => answer.status === 409);
  expect(winners).toHaveLength(1);
  expect(losers).toHaveLength(ACQUIRES - 1);
  for (const loser of losers) expect(loser.body).toMatchObject({ code: "locked_elsewhere" });

  const winnerIndex = answers.findIndex((answer) => answer.status === 200);
  const [lock] = await db.query<{ machineId: string; fence: string }>(
    `SELECT machine_id AS "machineId", fence FROM run_locks WHERE profile_id = $1`,
    [profileId],
  );
  expect(lock?.machineId).toBe(members[winnerIndex]!.machineId);
  const [profile] = await db.query<{ fenceSeq: string }>(`SELECT fence_seq AS "fenceSeq" FROM profiles WHERE id = $1`, [profileId]);
  expect(Number(profile?.fenceSeq)).toBe(winners[0]!.body.fence);
  expect(losers.every((loser) => loser.body.machineName === members[winnerIndex]!.machineName)).toBe(true);
});
