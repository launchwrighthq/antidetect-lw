// R201, R202, R204, R206 and R207 across two cores on two replicas: share,
// the run lock, the download of the new head, takeover of a live lock and the
// force takeover of a stale one. R207 shifts the server clock, so it runs last.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEAM_HEARTBEAT_SECONDS, TEAM_LOCK_LEASE_SECONDS } from "@antidetect/contracts";
import { isLeftOut, listFiles, travelHashes, writeSessionFiles } from "./support/profileFiles.ts";
import {
  codeOf,
  createProfile,
  launch,
  launchOk,
  shareProfile,
  stopOk,
  teamView,
  waitRunning,
  waitSynced,
  waitTeam,
} from "./support/profiles.ts";
import { openJoinedTeam, POLL_WAIT_MS, type TeamHarness } from "./support/teamHarness.ts";

// One heartbeat, one server call timeout and the outside load.
const ONE_HEARTBEAT_MS = (TEAM_HEARTBEAT_SECONDS + 15) * 1000;

describe("the run lock across two cores", () => {
  let harness: TeamHarness;
  let groupId: string;

  beforeAll(async () => {
    harness = await openJoinedTeam();
    groupId = await harness.defaultGroupId();
  }, 400_000);

  afterAll(async () => {
    await harness?.close();
  }, 120_000);

  async function sharedProfile(label: string): Promise<string> {
    const { a, b } = harness;
    const id = await createProfile(a.core, { name: `${label}-${randomBytes(4).toString("hex")}` });
    await writeSessionFiles(a.core.userDataDir(id), `${label}-share`);
    await shareProfile(a.core, id, groupId);
    await waitTeam(b.core, id, "listed on core B", () => true);
    return id;
  }

  async function committedRevisions(id: string): Promise<Array<{ rev: number; machine: string }>> {
    const rows = await harness.db.query<{ rev: number; machine: string }>(
      `SELECT r.rev, m.name AS machine FROM profile_revisions r JOIN machines m ON m.id = r.machine_id
       WHERE r.profile_id = $1 AND r.state = 'committed' ORDER BY r.rev`,
      [id],
    );
    return rows.rows;
  }

  it("R201 share keeps the local id and makes revision 1", async () => {
    const { a, b } = harness;
    const id = await createProfile(a.core, { name: `R201-${randomBytes(4).toString("hex")}` });
    await writeSessionFiles(a.core.userDataDir(id), "r201");
    await shareProfile(a.core, id, groupId);

    const view = await teamView(a.core, id);
    expect(view.groupId).toBe(groupId);
    expect(view.sync).toMatchObject({ state: "synced", localRev: 1, headRev: 1 });
    const server = await harness.db.query<{ head_rev: number; group_id: string }>(
      "SELECT head_rev, group_id FROM profiles WHERE id = $1",
      [id],
    );
    expect(server.rows).toEqual([{ head_rev: 1, group_id: groupId }]);
    expect(await committedRevisions(id)).toEqual([{ rev: 1, machine: a.machineName }]);
    const onB = await waitTeam(b.core, id, "listed with head 1", (team) => team.sync.headRev === 1);
    expect(onB.groupId).toBe(groupId);
  }, 240_000);

  it("R202 R204 B gets locked_elsewhere while A runs, then downloads A's files after the stop", async () => {
    const { a, b } = harness;
    const id = await sharedProfile("R204");
    await launchOk(a.core, id);
    await waitTeam(a.core, id, "lock mine", (team) => team.lock.state === "mine");

    const refused = await launch(b.core, id);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "locked_elsewhere", machineName: a.machineName, userName: harness.owner.email });
    expect((refused.body as { since?: unknown }).since).toEqual(expect.any(String));

    await writeSessionFiles(a.core.userDataDir(id), "r204-session");
    await stopOk(a.core, id);
    const afterStop = await waitSynced(a.core, id);
    expect(afterStop.sync.headRev).toBe(2);
    const hashesA = await travelHashes(a.core.userDataDir(id));

    await launchOk(b.core, id);
    await waitTeam(b.core, id, "lock mine at revision 2", (team) => team.lock.state === "mine" && team.sync.localRev === 2);
    expect(await travelHashes(b.core.userDataDir(id))).toEqual(hashesA);
    expect((await listFiles(b.core.userDataDir(id))).filter(isLeftOut)).toEqual([]);

    await stopOk(b.core, id);
    await waitSynced(b.core, id);
  }, 300_000);

  it("R206 takeover from B stops A within one heartbeat, A uploads, B launches the new head", async () => {
    const { a, b } = harness;
    const id = await sharedProfile("R206");
    await launchOk(a.core, id);
    await waitTeam(a.core, id, "lock mine", (team) => team.lock.state === "mine");
    await writeSessionFiles(a.core.userDataDir(id), "r206-session");

    // The takeover route asks A to stop, waits for the release and launches B.
    const askedAt = Date.now();
    const takeover = b.core.api.call("POST", `/api/profiles/${id}/takeover`, { display: "hidden" });

    await waitRunning(a.core, id, false, ONE_HEARTBEAT_MS);
    expect(Date.now() - askedAt).toBeLessThanOrEqual(ONE_HEARTBEAT_MS);

    const launched = await takeover;
    expect(launched.status, JSON.stringify(launched.body)).toBe(200);
    await waitRunning(b.core, id, true);
    const hashesA = await travelHashes(a.core.userDataDir(id));
    await waitTeam(b.core, id, "head and local revision 2", (team) => team.sync.headRev === 2 && team.sync.localRev === 2);
    expect(await travelHashes(b.core.userDataDir(id))).toEqual(hashesA);
    expect(await committedRevisions(id)).toEqual([
      { rev: 1, machine: a.machineName },
      { rev: 2, machine: a.machineName },
    ]);

    await stopOk(b.core, id);
    await waitSynced(b.core, id);
  }, 300_000);

  it("R207 force takeover waits for the lease to expire, and A's later upload is a conflict", async () => {
    const { a, b } = harness;
    const id = await sharedProfile("R207");
    await launchOk(a.core, id);
    await waitTeam(a.core, id, "lock mine", (team) => team.lock.state === "mine");

    const early = await b.core.api.call("POST", `/api/profiles/${id}/takeover`, { force: true, display: "hidden" });
    expect(early.status, JSON.stringify(early.body)).toBe(409);
    expect(await launch(b.core, id)).toMatchObject({ status: 409 });

    // A loses the server; the server clock passes the lease.
    a.gate.cut();
    harness.clock.offsetMs += (TEAM_LOCK_LEASE_SECONDS + 5) * 1000;
    await waitTeam(b.core, id, "lock stale", (team) => team.lock.state === "stale", POLL_WAIT_MS);

    const forced = await b.core.api.call("POST", `/api/profiles/${id}/takeover`, { force: true, display: "hidden" });
    expect(forced.status, JSON.stringify(forced.body)).toBe(200);
    await waitRunning(b.core, id, true);
    await writeSessionFiles(b.core.userDataDir(id), "r207-b");
    await stopOk(b.core, id);
    expect((await waitSynced(b.core, id)).sync.headRev).toBe(2);

    a.gate.restore();
    const stopA = await a.core.api.call("POST", `/api/profiles/${id}/stop`);
    expect([200, 404, 409]).toContain(stopA.status);
    const conflict = await waitTeam(a.core, id, "conflict", (team) => team.sync.state === "conflict", 90_000);
    expect(conflict.conflict?.server.machineName).toBe(b.machineName);
    expect(await committedRevisions(id)).toEqual([
      { rev: 1, machine: a.machineName },
      { rev: 2, machine: b.machineName },
    ]);
    const launchInConflict = await launch(a.core, id);
    expect(launchInConflict.status).toBe(409);
    expect(codeOf(launchInConflict)).toBe("sync_conflict");
  }, 300_000);
});
