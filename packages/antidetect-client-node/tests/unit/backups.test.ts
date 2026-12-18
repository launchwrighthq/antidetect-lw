// Session.backup, Session.listBackups, Client.backupJob and their fakes (live-backup spec 2.7).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AntidetectError, Client, DiskFull, LiveCopyLocked, LiveCopyTorn, ProfileBusy, Session, TimeoutError, type BackupEntry, type BackupJob } from "../../src/index.ts";
import { FakeClient, FakeSession } from "../../src/testing.ts";
import { Transport } from "../../src/transport.ts";
import { StubDaemon } from "./stub_daemon.ts";

const START = "/api/profiles/p%201/backups";
const JOB = "/api/transfer-jobs/job-1";

function job(state: BackupJob["state"], error: string | null = null): BackupJob {
  return {
    id: "job-1",
    kind: "backup",
    profileId: "p 1",
    state,
    bytesDone: 0,
    bytesTotal: 0,
    path: null,
    size: null,
    error,
    startedAt: "2026-12-15T10:00:00.000Z",
    finishedAt: null,
  };
}

const BACKUP: BackupEntry = {
  id: "backup-1",
  profileId: "p 1",
  profileName: "Daily",
  path: "/b/1.adbackup",
  size: 2048,
  kind: "manual",
  live: true,
  createdAt: "2026-12-15T10:00:00.000Z",
};

let stub: StubDaemon;
let session: Session;

beforeEach(async () => {
  stub = await StubDaemon.start();
  session = new Session(new Transport(stub.url, 5000), "p 1", false);
});

afterEach(async () => {
  await stub.close();
});

describe("Session.backup", () => {
  it("waits for the job and returns it done", async () => {
    stub.route("POST", START, { status: 202, body: { job: job("running") } });
    stub.route("GET", JOB, { body: job("running") });
    stub.route("GET", JOB, { body: job("done") });
    expect(await session.backup()).toEqual(job("done"));
    expect(stub.requests.map((request) => `${request.method} ${request.url}`)).toEqual([`POST ${START}`, `GET ${JOB}`, `GET ${JOB}`]);
  });

  it("returns the running job without wait, and Client.backupJob reads it", async () => {
    stub.route("POST", START, { status: 202, body: { job: job("running") } });
    stub.route("GET", JOB, { body: job("done") });
    expect(await session.backup({ wait: false })).toEqual(job("running"));
    expect(await new Client({ baseUrl: stub.url }).backupJob("job-1")).toEqual(job("done"));
    expect(stub.requests).toHaveLength(2);
  });

  it.each([
    ["live_copy_torn: Default/Cookies failed the SQLite check 3 times", LiveCopyTorn, "live_copy_torn"],
    ["live_copy_locked: Default/History was locked in 3 tries (EBUSY)", LiveCopyLocked, "live_copy_locked"],
    ["disk_full", DiskFull, "disk_full"],
    ["the archive could not be written", AntidetectError, "backup_failed"],
  ] as const)("throws the error of the code of a failed job: %s", async (error, ErrorClass, code) => {
    stub.route("POST", START, { status: 202, body: { job: job("failed", error) } });
    const thrown = await session.backup().catch((caught: unknown) => caught);
    expect(thrown).toBeInstanceOf(ErrorClass);
    expect(thrown).toMatchObject({ code });
    expect((thrown as Error).message).toContain(error);
  });

  it("throws ProfileBusy when the core refuses the start", async () => {
    stub.route("POST", START, { status: 409, body: { code: "profile_busy", message: "busy with a running restore" } });
    await expect(session.backup()).rejects.toBeInstanceOf(ProfileBusy);
  });

  it("throws timeout when the job runs past the timeout", async () => {
    stub.route("POST", START, { status: 202, body: { job: job("running") } });
    stub.route("GET", JOB, { body: job("running") });
    const thrown = await session.backup({ timeout: 50 }).catch((caught: unknown) => caught);
    expect(thrown).toBeInstanceOf(TimeoutError);
    expect((thrown as Error).message).toBe("backup job job-1 still runs after 50 ms");
  });
});

describe("Session.listBackups", () => {
  it("reads the backups of the profile", async () => {
    stub.route("GET", "/api/backups", { body: [BACKUP] });
    expect(await session.listBackups()).toEqual([BACKUP]);
    expect(stub.requests[0]?.url).toBe("/api/backups?profileId=p+1");
  });
});

describe("the backup fakes", () => {
  it("back up, list and read the job, live while the session is open", async () => {
    const fake = new FakeClient();
    const opened = await fake.open("p1");
    const done = await opened.backup();
    expect(done.state).toBe("done");
    expect((await opened.listBackups())[0]?.live).toBe(true);
    expect(await fake.backupJob(done.id)).toEqual(done);
    await opened.close();
    await opened.backup({ wait: false });
    expect((await opened.listBackups()).map((entry) => entry.live)).toEqual([false, true]);
    await expect(fake.backupJob("job-none")).rejects.toMatchObject({ code: "not_found" });
    expect(opened.calls).toContainEqual(["backup", { wait: true, timeout: 600000 }]);
  });

  it("throw a scripted failed job only with wait", async () => {
    const fake = new FakeSession();
    fake.answer("backup", job("failed", "live_copy_torn: Default/History"));
    await expect(fake.backup()).rejects.toBeInstanceOf(LiveCopyTorn);
    expect((await fake.backup({ wait: false })).state).toBe("failed");
  });
});
