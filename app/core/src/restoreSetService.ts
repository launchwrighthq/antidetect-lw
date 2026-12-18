// Stop all and the restore set (stop-all-restore spec 2.2 to 2.4). Stop all saves
// the set, cancels the launch and restore batches, then stops every running and
// launching profile in one stop batch. Restore launches the set in one batch.

import type { RestoreLaunchAck, RestoreSet, StopAllAck } from "@antidetect/contracts";
import { conflict } from "./errors.ts";
import { planProfileAction } from "./batchActions.ts";
import type { BatchJobs } from "./batchRunner.ts";
import { planRestore, restoreParams } from "./restorePlan.ts";
import type { RunningRecordStore } from "./runningRecordStore.ts";

export interface RestoreSetService {
  // A core start, before the API listens.
  saveLeftover(): number;
  stopAll(): Promise<StopAllAck>;
  read(): RestoreSet | null;
  launch(): Promise<RestoreLaunchAck>;
  discard(): void;
}

function noRestoreSet(): Error {
  return conflict("no restore set exists", { code: "no_restore_set" });
}

function restoreSetChanged(): Error {
  return conflict("a Stop all replaced the restore set during the restore; read it and restore again", {
    code: "restore_set_changed",
  });
}

export function createRestoreSetService(record: RunningRecordStore, jobs: BatchJobs): RestoreSetService {
  const { sessions } = jobs.deps.ctx;

  function activeIds(): string[] {
    const running = sessions.listActive().map((session) => session.profileId);
    return [...new Set([...running, ...(sessions.launchingIds?.() ?? [])])];
  }

  function cancelLaunches(): void {
    for (const batch of jobs.store.list(true)) {
      if (batch.action === "launch" || batch.action === "restore") jobs.runner.cancel(batch.id);
    }
  }

  return {
    saveLeftover: () => record.saveLeftover(),
    async stopAll() {
      sessions.beginStopAll?.();
      const ids = activeIds();
      if (ids.length === 0) throw conflict("no profile runs or launches", { code: "nothing_running" });
      // A stopping core refuses before the writes. A core stop during the plan below
      // keeps the record, so its next start saves the same rows as a core_stop set.
      jobs.runner.assertAccepting();
      const saved = record.saveSet("stop_all");
      cancelLaunches();
      const plan = await planProfileAction(jobs.deps, "stop", ids, {});
      // stopAll marks the batch for the UI after a window reload. No secret.
      const batch = jobs.runner.start("stop", { ...plan, storedParams: { ...plan.storedParams, stopAll: true }, ignoreHeld: true });
      return { batchId: batch.id, saved };
    },
    read: () => record.read(),
    async launch() {
      const set = record.read();
      if (set === null) throw noRestoreSet();
      const rows = record.rows();
      const plan = await planRestore(jobs.deps, rows.map((row) => row.profileId), restoreParams(rows), "ui");
      // A second click during the plan finds the set gone; a Stop all finds a new one.
      const batch = record.consumeSet(set.savedAt, () => jobs.runner.start("restore", plan));
      if (batch === null) throw record.read() === null ? noRestoreSet() : restoreSetChanged();
      return { batchId: batch.id };
    },
    discard: () => {
      record.discard();
    },
  };
}
