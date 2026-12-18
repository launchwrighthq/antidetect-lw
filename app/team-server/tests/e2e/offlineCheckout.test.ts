// R401 and R402: a profile checked out to core A launches while the server
// does not answer A, core B sees it locked with the end date, check-in uploads
// and releases, and an admin cancel on B turns A's later upload into a conflict.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { travelHashes, writeSessionFiles } from "./support/profileFiles.ts";
import {
  codeOf,
  createProfile,
  launch,
  launchOk,
  shareProfile,
  stopOk,
  teamView,
  waitSynced,
  waitTeam,
} from "./support/profiles.ts";
import { openJoinedTeam, type TeamHarness } from "./support/teamHarness.ts";

const DAY_MS = 86_400_000;
// The end date comes from the server clock; one hour covers the test run.
const UNTIL_SLACK_MS = 3_600_000;

describe("offline checkout across two cores", () => {
  let harness: TeamHarness;
  let profileId: string;

  beforeAll(async () => {
    harness = await openJoinedTeam();
    const { a, b } = harness;
    profileId = await createProfile(a.core, { name: `R401-${randomBytes(4).toString("hex")}` });
    await writeSessionFiles(a.core.userDataDir(profileId), "r401-share");
    await shareProfile(a.core, profileId, await harness.defaultGroupId());
    await waitTeam(b.core, profileId, "listed on core B", () => true);
  }, 400_000);

  afterAll(async () => {
    await harness?.close();
  }, 120_000);

  it("R401 launches offline on A and shows the lock with its end date on B", async () => {
    const { a, b } = harness;
    const checkedOutAt = Date.now();
    await a.core.api.post(`/api/profiles/${profileId}/checkout`, { days: 2 });
    const onA = await teamView(a.core, profileId);
    expect(onA.lock).toMatchObject({ state: "mine", kind: "checkout" });

    a.gate.cut();
    await harness.waitState(a.core, "offline");
    await launchOk(a.core, profileId);
    await writeSessionFiles(a.core.userDataDir(profileId), "r401-offline");
    await stopOk(a.core, profileId);

    const onB = await waitTeam(b.core, profileId, "checkout lock", (team) => team.lock.kind === "checkout");
    expect(onB.lock).toMatchObject({ state: "other", kind: "checkout", machineName: a.machineName });
    const until = Date.parse(onB.lock.until ?? "");
    expect(Math.abs(until - (checkedOutAt + 2 * DAY_MS))).toBeLessThan(UNTIL_SLACK_MS);
    const refused = await launch(b.core, profileId);
    expect(refused.status).toBe(409);
    expect(codeOf(refused)).toBe("locked_elsewhere");
  }, 300_000);

  it("R402 check-in uploads and releases; an admin cancel makes A's later upload a conflict", async () => {
    const { a, b } = harness;
    a.gate.restore();
    await harness.waitState(a.core, "online");
    await a.core.api.post(`/api/profiles/${profileId}/checkin`, {});
    const checkedIn = await waitSynced(a.core, profileId);
    expect(checkedIn.sync.headRev).toBe(2);
    const hashesA = await travelHashes(a.core.userDataDir(profileId));

    await waitTeam(b.core, profileId, "lock free at head 2", (team) => team.lock.state === "free" && team.sync.headRev === 2);
    await launchOk(b.core, profileId);
    expect(await travelHashes(b.core.userDataDir(profileId))).toEqual(hashesA);
    await stopOk(b.core, profileId);
    await waitSynced(b.core, profileId);

    await waitTeam(a.core, profileId, "head 3 seen on A", (team) => team.sync.headRev === 3);
    await a.core.api.post(`/api/profiles/${profileId}/checkout`, { days: 1 });
    a.gate.cut();
    await harness.waitState(a.core, "offline");
    await b.core.api.post(`/api/profiles/${profileId}/checkout/cancel`);
    await launchOk(a.core, profileId);
    await writeSessionFiles(a.core.userDataDir(profileId), "r402-after-cancel");
    await stopOk(a.core, profileId);

    a.gate.restore();
    await harness.waitState(a.core, "online");
    const checkin = await a.core.api.call("POST", `/api/profiles/${profileId}/checkin`, {});
    expect([200, 204, 409]).toContain(checkin.status);
    await waitTeam(a.core, profileId, "conflict after the cancel", (team) => team.sync.state === "conflict", 90_000);
    const head = await harness.db.query<{ head_rev: number }>("SELECT head_rev FROM profiles WHERE id = $1", [profileId]);
    expect(head.rows[0]?.head_rev).toBe(3);
  }, 300_000);
});
