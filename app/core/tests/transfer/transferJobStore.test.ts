// The transfer_jobs rows (profile-backup-transfer spec 2.13, D12): one running
// job per profile, progress with a heartbeat, and the restart rule that marks a
// stale running job interrupted and deletes its .partial file.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { HttpError } from "../../src/errors.ts";
import { liveStagingFolder } from "../../src/transfer/liveCopy.ts";
import { TransferJobStore } from "../../src/transfer/transferJobStore.ts";
import { openWorld, type TransferWorld } from "./exportFixtures.ts";

let world: TransferWorld;
let now: Date;
const clock = (): Date => now;

beforeEach(async () => {
  world = await openWorld();
  now = new Date("2026-11-23T10:00:00.000Z");
});

afterEach(async () => {
  await world.close();
});

describe("transfer jobs", () => {
  it("refuses a second running job of one profile with profile_busy and the operation", () => {
    const jobs = new TransferJobStore(world.db, "core-a", clock);
    const first = jobs.start("export", "p1", 100);
    let refused: unknown = null;
    try {
      new TransferJobStore(world.db, "core-b", clock).start("backup", "p1", 50);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(HttpError);
    expect((refused as HttpError).statusCode).toBe(409);
    expect((refused as HttpError).code).toBe("profile_busy");
    expect((refused as HttpError).fields).toEqual({ operation: "export" });
    expect(jobs.runningOperation("p1")).toBe("export");
    expect(jobs.start("backup", "p2", 10).profileId).toBe("p2");
    jobs.finish(first.id, { state: "done" });
    expect(jobs.runningOperation("p1")).toBeNull();
  });

  it("reports byte progress up to bytesTotal and fills it on done", () => {
    const jobs = new TransferJobStore(world.db, "core-a", clock);
    const job = jobs.start("export", "p1", 1000, "/tmp/out.adprofile");
    jobs.progress(job.id, 400);
    expect(jobs.get(job.id)).toMatchObject({ state: "running", bytesDone: 400, bytesTotal: 1000, path: "/tmp/out.adprofile" });
    const done = jobs.finish(job.id, { state: "done" });
    expect(done).toMatchObject({ state: "done", bytesDone: 1000, error: null });
    expect(done.finishedAt).toBe(now.toISOString());
  });

  it("marks a stale running job interrupted, deletes its .partial, and keeps a live job of a second core (D12)", async () => {
    const stalePath = join(world.dir, "old.adprofile");
    await writeFile(`${stalePath}.partial`, "half an archive");
    const crashed = new TransferJobStore(world.db, "core-crashed", clock);
    const stale = crashed.start("export", "p1", 100, stalePath);

    now = new Date(now.getTime() + 90_000);
    const live = new TransferJobStore(world.db, "core-live", clock).start("backup", "p2", 100, join(world.dir, "live.adbackup"));
    // A stale job no longer holds its profile.
    now = new Date(now.getTime() + 60_000);
    expect(crashed.runningOperation("p1")).toBeNull();

    const restarted = new TransferJobStore(world.db, "core-restarted", clock);
    await restarted.recoverInterrupted();
    expect(restarted.get(stale.id)).toMatchObject({ state: "failed", error: "interrupted" });
    expect(existsSync(`${stalePath}.partial`)).toBe(false);
    expect(restarted.get(live.id)?.state).toBe("running");
  });

  it("keeps a job alive while its owner refreshes the heartbeat", async () => {
    const jobs = new TransferJobStore(world.db, "core-a", clock);
    const job = jobs.start("backup", "p1", 100);
    now = new Date(now.getTime() + 100_000);
    jobs.progress(job.id, 10);
    now = new Date(now.getTime() + 100_000);
    await new TransferJobStore(world.db, "core-b", clock).recoverInterrupted();
    expect(jobs.get(job.id)?.state).toBe("running");
    expect(jobs.runningOperation("p1")).toBe("backup");
  });

  it("lets a launch through a live backup row and holds the other transfers (live-backup D4)", () => {
    const jobs = new TransferJobStore(world.db, "core-a", clock);
    jobs.start("backup", "p1", 0, null, true);
    expect(jobs.runningOperation("p1")).toBe("backup");
    expect(jobs.launchBlocking("p1")).toBeNull();
    expect(() => jobs.start("restore", "p1", 0)).toThrow(HttpError);
    jobs.start("backup", "p2", 0);
    expect(jobs.launchBlocking("p2")).toBe("backup");
  });

  it("deletes the live staging folder of an interrupted backup", async () => {
    const jobs = new TransferJobStore(world.db, "core-a", clock);
    const job = jobs.start("backup", "p1", 0, null, true);
    jobs.setPath(job.id, join(world.backupFolder, "p1", "2026-11-23T10-00-00-000Z.adbackup"));
    const staging = liveStagingFolder(world.backupFolder, job.id);
    await mkdir(join(staging, "Default"), { recursive: true });
    await jobs.interruptOwn();
    expect(jobs.get(job.id)).toMatchObject({ state: "failed", error: "interrupted" });
    expect(existsSync(staging)).toBe(false);
  });
});
