// The end of a transfer job whose core stops (profile-backup-transfer spec 2.13,
// D12, D14). A clean stop ends the running jobs of its own process as
// interrupted and removes their .partial files. After an unclean stop, the
// recovery timer of a core that keeps running marks the row once its heartbeat
// is stale.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { McpServer } from "@antidetect/mcp";
import type { SqliteProfileStore } from "@antidetect/profiles";
import { CookieReads } from "../../src/transfer/cookieRead.ts";
import type { CoreContext } from "../../src/coreApi.ts";
import { createCoreService } from "../../src/service.ts";
import { startJobRecovery } from "../../src/transfer/jobRecovery.ts";
import { STALE_AFTER_MS, TransferJobStore } from "../../src/transfer/transferJobStore.ts";
import { DEVICE_ID, PASSPHRASE, listFiles, openCore, openWorld, type TransferWorld } from "./exportFixtures.ts";

let world: TransferWorld;

beforeEach(async () => {
  world = await openWorld();
});

afterEach(async () => {
  await world.close();
});

// An archive write that puts half a file at the .partial path and waits for the test.
function pausedWrite(): { wrap: (profiles: SqliteProfileStore) => SqliteProfileStore; writing: Promise<void>; finish: () => void } {
  let writing!: () => void;
  let finish!: () => void;
  const started = new Promise<void>((resolve) => (writing = resolve));
  const released = new Promise<void>((resolve) => (finish = resolve));
  const wrap = (profiles: SqliteProfileStore): SqliteProfileStore =>
    Object.assign(Object.create(profiles) as SqliteProfileStore, {
      async exportProfile(_id: string, destPath: string): Promise<string> {
        await writeFile(destPath, "half an archive");
        writing();
        await released;
        return destPath;
      },
    });
  return { wrap, writing: started, finish };
}

describe("transfer job interrupt", () => {
  it("a clean stop during an export marks the job interrupted and leaves no .partial (D12, D14)", async () => {
    const paused = pausedWrite();
    const core = openCore(world, { wrapProfiles: paused.wrap });
    const profile = await world.profiles.create({ name: "Quit Mid Export", deviceProfileId: DEVICE_ID });
    const started = await core.exports.start(profile.id, { passphrase: PASSPHRASE });
    await paused.writing;
    expect(existsSync(`${started.path!}.partial`)).toBe(true);

    const context = { transfer: { jobs: core.jobs, cookieReads: new CookieReads() } } as unknown as CoreContext;
    const service = createCoreService(
      { context, mcpServer: {} as McpServer, sessions: core.sessions },
      { host: "127.0.0.1", port: 0, mcp: { enabled: false, host: "127.0.0.1", port: 0 }, engine: "fake" },
    );
    await service.stop();
    expect(core.jobs.get(started.id)).toMatchObject({ state: "failed", error: "interrupted" });
    expect(await listFiles(world.exportFolder)).toEqual([]);

    // The write that was still running ends late and changes neither the row nor the folder.
    paused.finish();
    expect(await core.exports.settled(started.id)).toMatchObject({ state: "failed", error: "interrupted" });
    expect(await listFiles(world.exportFolder)).toEqual([]);
  });

  it("the recovery timer marks a row whose heartbeat stopped while the core keeps running (D12)", async () => {
    let now = new Date("2026-11-23T10:00:00.000Z");
    const clock = (): Date => now;
    const partialOf = join(world.dir, "quit.adprofile");
    await writeFile(`${partialOf}.partial`, "half an archive");
    const killed = new TransferJobStore(world.db, "core-killed", clock).start("export", "p1", 100, partialOf);
    const peer = new TransferJobStore(world.db, "core-peer", clock);
    const live = peer.start("backup", "p2", 100);

    // The core starts again 30 s later: the start check finds the row still fresh.
    now = new Date(now.getTime() + 30_000);
    const restarted = new TransferJobStore(world.db, "core-restarted", clock);
    await restarted.recoverInterrupted();
    expect(restarted.get(killed.id)?.state).toBe("running");

    const recovery = startJobRecovery(restarted, 20);
    try {
      now = new Date(now.getTime() + STALE_AFTER_MS);
      peer.heartbeat(live.id);
      await vi.waitFor(
        () => {
          expect(restarted.get(killed.id)).toMatchObject({ state: "failed", error: "interrupted" });
          expect(existsSync(`${partialOf}.partial`)).toBe(false);
        },
        { timeout: 5_000, interval: 20 },
      );
      expect(restarted.get(live.id)?.state).toBe("running");
    } finally {
      await recovery.stop();
    }
  });
});
