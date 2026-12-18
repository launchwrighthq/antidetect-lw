// Scheduled backups (profile-backup-transfer spec 2.14, D13) with a fake clock:
// two core processes on one database run one backup per profile and slot,
// retention keeps the newest N, and an unchanged profile is skipped.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackupScheduler, type BackupScheduler } from "../../src/transfer/backupScheduler.ts";
import { DEVICE_ID, openCore, openWorld, type TransferCore, type TransferWorld } from "./exportFixtures.ts";

const HOUR = 3_600_000;

let world: TransferWorld;
let now: Date;
const clock = (): Date => now;

beforeEach(async () => {
  world = await openWorld();
  now = new Date("2026-11-23T10:30:00.000Z");
});

afterEach(async () => {
  await world.close();
});

function schedulerFor(core: TransferCore): BackupScheduler {
  return createBackupScheduler({
    db: world.db,
    profiles: world.profiles,
    sessions: core.sessions,
    backups: core.backups,
    settings: world.settings,
    clock,
  });
}

describe("backup schedule", () => {
  it("does nothing while scheduled backups are off", async () => {
    const scheduler = schedulerFor(openCore(world, { clock }));
    await world.profiles.create({ name: "Off", deviceProfileId: DEVICE_ID });
    expect(await scheduler.tick()).toEqual({ ran: [], failed: [], skipped: [] });
    expect(world.backupStore.list()).toEqual([]);
  });

  it("runs one backup per profile and slot with two core processes on one database (D13)", async () => {
    world.settings.update({ backupsEnabled: true, backupIntervalHours: 6, backupKeep: 2 });
    const first = schedulerFor(openCore(world, { owner: "core-a", clock }));
    const second = schedulerFor(openCore(world, { owner: "core-b", clock }));
    const alpha = await world.profiles.create({ name: "Alpha", deviceProfileId: DEVICE_ID });
    const beta = await world.profiles.create({ name: "Beta", deviceProfileId: DEVICE_ID });
    await world.profiles.create({ name: "Temp", deviceProfileId: DEVICE_ID, ephemeral: true });

    const [a, b] = await Promise.all([first.tick(), second.tick()]);
    expect([...a.ran, ...b.ran].sort()).toEqual([alpha.id, beta.id].sort());
    expect(world.backupStore.list()).toHaveLength(2);
    expect(world.db.prepare("SELECT COUNT(*) AS n FROM backup_slots").get()).toEqual({ n: 2 });

    // Not due again inside the interval.
    now = new Date(now.getTime() + 2 * HOUR);
    expect(await first.tick()).toEqual({ ran: [], failed: [], skipped: [] });

    // Due, but neither profile launched since its backup.
    now = new Date(now.getTime() + 5 * HOUR);
    const unchanged = await second.tick();
    expect(unchanged.ran).toEqual([]);
    expect(unchanged.skipped.map((skip) => skip.reason)).toEqual(["unchanged", "unchanged"]);

    // Three more launched slots: the newest two backups of Alpha stay.
    for (let round = 0; round < 3; round += 1) {
      await world.profiles.update(alpha.id, { lastLaunchedAt: new Date(now.getTime() + HOUR).toISOString() });
      now = new Date(now.getTime() + 6 * HOUR);
      const [x, y] = await Promise.all([first.tick(), second.tick()]);
      expect([...x.ran, ...y.ran]).toEqual([alpha.id]);
    }
    const kept = world.backupStore.list(alpha.id);
    expect(kept).toHaveLength(2);
    expect(kept.every((record) => record.kind === "scheduled")).toBe(true);
    expect(world.backupStore.list(beta.id)).toHaveLength(1);
    const outcomes = world.db.prepare("SELECT DISTINCT outcome FROM backup_slots").all();
    expect(outcomes).toEqual([{ outcome: "done" }]);
  });

  it("backs up a due running profile live at the tick, also with no launch since its newest backup (live-backup D5)", async () => {
    world.settings.update({ backupsEnabled: true, backupIntervalHours: 6 });
    const core = openCore(world, { clock });
    const scheduler = schedulerFor(core);
    const profile = await world.profiles.create({ name: "Live", deviceProfileId: DEVICE_ID });
    await core.sessions.launch(profile.id, { display: "hidden" });

    expect(await scheduler.tick()).toEqual({ ran: [profile.id], failed: [], skipped: [] });
    expect(world.backupStore.list(profile.id)).toMatchObject([{ kind: "scheduled", live: true }]);
    expect(core.sessions.get(profile.id)).toBeDefined();

    // The launch is older than the newest backup, and the running profile still counts as changed.
    now = new Date(now.getTime() + 7 * HOUR);
    expect((await scheduler.tick()).ran).toEqual([profile.id]);
    expect(world.backupStore.list(profile.id)).toHaveLength(2);
    await core.sessions.stop(profile.id);
  });

  it("skips a stopped profile that another hold hides as busy, and frees its slot", async () => {
    world.settings.update({ backupsEnabled: true });
    const core = openCore(world, { clock });
    const scheduler = schedulerFor(core);
    const profile = await world.profiles.create({ name: "Held", deviceProfileId: DEVICE_ID });
    let report: Awaited<ReturnType<BackupScheduler["tick"]>> | null = null;
    await core.sessions.whileIdle(profile.id, async () => {
      report = await scheduler.tick();
    });
    expect(report).toEqual({ ran: [], failed: [], skipped: [{ profileId: profile.id, reason: "busy" }] });
    expect(world.db.prepare("SELECT COUNT(*) AS n FROM backup_slots").get()).toEqual({ n: 0 });
    expect((await scheduler.tick()).ran).toEqual([profile.id]);
  });
});
