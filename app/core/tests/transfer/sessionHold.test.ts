// The profile hold of a transfer job. An export or a backup
// of a running profile runs live and takes no hold. A launch during an in-place
// job answers profile_busy with the operation, in this core and in a second core
// on the same database. A scheduled backup due during a run runs at the tick.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../../src/errors.ts";
import { createBackupScheduler } from "../../src/transfer/backupScheduler.ts";
import { DEVICE_ID, PASSPHRASE, gatedWrites, openCore, openWorld, type TransferWorld } from "./exportFixtures.ts";

let world: TransferWorld;

beforeEach(async () => {
  world = await openWorld();
});

afterEach(async () => {
  await world.close();
});

async function refusal(promise: Promise<unknown>): Promise<HttpError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(HttpError);
  return error as HttpError;
}

describe("profile hold", () => {
  it("exports a running profile live, with no hold on the session", async () => {
    const core = openCore(world);
    const profile = await world.profiles.create({ name: "Running", deviceProfileId: DEVICE_ID });
    await core.sessions.launch(profile.id, { display: "hidden" });

    const job = await core.exports.settled((await core.exports.start(profile.id, { passphrase: PASSPHRASE })).id);
    expect(job).toMatchObject({ kind: "export", state: "done" });
    expect(core.sessions.get(profile.id)).toBeDefined();
    await core.sessions.stop(profile.id);
  });

  it("answers a launch during an export with profile_busy and operation export, here and in a second core", async () => {
    const gate = gatedWrites();
    const core = openCore(world, { wrapProfiles: gate.wrap });
    const other = openCore(world, { owner: "core-b" });
    const profile = await world.profiles.create({ name: "Exporting", deviceProfileId: DEVICE_ID });

    const job = await core.exports.start(profile.id, { passphrase: PASSPHRASE });
    const here = await refusal(core.sessions.launch(profile.id, { display: "hidden" }));
    expect(here.statusCode).toBe(409);
    expect(here.code).toBe("profile_busy");
    expect(here.fields).toEqual({ operation: "export" });
    const there = await refusal(other.sessions.launch(profile.id, { display: "hidden" }));
    expect(there.code).toBe("profile_busy");
    expect(there.fields).toEqual({ operation: "export" });
    const second = await refusal(core.backups.startManual(profile.id));
    expect(second.code).toBe("profile_busy");

    gate.release();
    expect((await core.exports.settled(job.id)).state).toBe("done");
    await core.sessions.launch(profile.id, { display: "hidden" });
    await core.sessions.stop(profile.id);
  });

  it("runs a scheduled backup that came due during a run at the tick, and none more at the stop", async () => {
    world.settings.update({ backupsEnabled: true, backupIntervalHours: 24 });
    let onStopped: (profileId: string) => void = () => {};
    const core = openCore(world, { onSessionEnded: (profileId) => onStopped(profileId) });
    const scheduler = createBackupScheduler({
      db: world.db,
      profiles: world.profiles,
      sessions: core.sessions,
      backups: core.backups,
      settings: world.settings,
      clock: () => new Date(),
    });
    onStopped = (profileId) => scheduler.onProfileStopped(profileId);
    const profile = await world.profiles.create({ name: "Due", deviceProfileId: DEVICE_ID });
    await core.sessions.launch(profile.id, { display: "hidden" });

    const report = await scheduler.tick();
    expect(report).toEqual({ ran: [profile.id], failed: [], skipped: [] });
    expect(core.sessions.get(profile.id)).toBeDefined();
    expect(core.backups.list(profile.id)).toMatchObject([{ kind: "scheduled", live: true }]);

    await core.sessions.stop(profile.id);
    expect((await scheduler.tick()).ran).toEqual([]);
    expect(core.backups.list(profile.id)).toHaveLength(1);
  });
});
