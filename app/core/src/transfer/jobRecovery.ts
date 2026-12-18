// The recovery timer of profile-backup-transfer spec 2.13 (D12). A core that
// stops uncleanly and starts again inside STALE_AFTER_MS finds its old running
// rows still fresh at start, so the start check alone misses them. This timer
// runs recoverInterrupted while the core runs and catches such a row once its
// heartbeat is stale.

import { STALE_AFTER_MS, type TransferJobStore } from "./transferJobStore.ts";

export const RECOVERY_INTERVAL_MS = STALE_AFTER_MS / 2;

export interface JobRecoveryHandle {
  // Stops the timer and waits for a pass in flight.
  stop(): Promise<void>;
}

// Every replica runs this timer. A live core refreshes the heartbeat of its own
// rows, so a pass marks only the rows of a core that stopped. Two replicas
// that mark one row at once end it once: finish changes only a running row.
export function startJobRecovery(
  jobs: Pick<TransferJobStore, "recoverInterrupted">,
  intervalMs = RECOVERY_INTERVAL_MS,
): JobRecoveryHandle {
  let inFlight: Promise<void> = Promise.resolve();
  const pass = (): void => {
    inFlight = inFlight.then(() =>
      jobs.recoverInterrupted().catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        process.stderr.write(`transfer job recovery pass failed; the next pass retries: ${reason}\n`);
      }),
    );
  };
  const timer = setInterval(pass, intervalMs);
  timer.unref();
  return {
    async stop() {
      clearInterval(timer);
      await inFlight;
    },
  };
}
