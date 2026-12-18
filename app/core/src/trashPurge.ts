// The trash auto-purge of organisation spec 2.8 (D7). A pass first takes the
// trashPurgeClaim row of the settings table, so one replica runs a pass per
// interval; a pass that cannot take the claim stops. It then purges each
// trashed profile older than trashRetentionDays. A failed purge goes to the
// service journal with the id and the folder, and the next pass retries it.

import type { BrowserProfile } from "@antidetect/profiles";
import type { SettingsStore } from "./settingsStore.ts";
import { purgeProfile, type TrashDeps } from "./trashLifecycle.ts";

export const PURGE_INTERVAL_MS = 60 * 60 * 1000;
// Shorter than the interval, so the next hourly pass of any replica can claim.
export const PURGE_CLAIM_TTL_MS = 50 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface TrashPurgeDeps extends TrashDeps {
  settings: Pick<SettingsStore, "trashRetentionDays" | "claimTrashPurge">;
}

export interface PurgePassResult {
  claimed: boolean;
  purged: string[];
}

export async function runPurgePass(deps: TrashPurgeDeps, now = new Date()): Promise<PurgePassResult> {
  const retentionDays = deps.settings.trashRetentionDays();
  if (retentionDays === 0) return { claimed: false, purged: [] };
  const staleBefore = new Date(now.getTime() - PURGE_CLAIM_TTL_MS).toISOString();
  if (!deps.settings.claimTrashPurge(now.toISOString(), staleBefore)) return { claimed: false, purged: [] };

  const cutoff = now.getTime() - retentionDays * DAY_MS;
  const isDue = (profile: BrowserProfile): boolean =>
    profile.deletedAt !== undefined && Date.parse(profile.deletedAt) < cutoff;
  const purged: string[] = [];
  for (const profile of await deps.profiles.list({ trashed: true })) {
    if (!isDue(profile)) continue;
    try {
      if (await purgeProfile(deps, profile.id, isDue)) purged.push(profile.id);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(
        `trashed profile ${profile.id} at ${profile.userDataDir} was not purged; the next pass retries: ${reason}\n`,
      );
    }
  }
  return { claimed: true, purged };
}

export interface TrashPurgeHandle {
  // Stops the timer and waits for a pass in flight.
  stop(): Promise<void>;
}

// Every replica runs this timer; the claim row makes one pass per interval do the work.
export function startTrashPurge(deps: TrashPurgeDeps, intervalMs = PURGE_INTERVAL_MS): TrashPurgeHandle {
  let inFlight: Promise<void> = Promise.resolve();
  const pass = (): void => {
    inFlight = inFlight.then(() =>
      runPurgePass(deps).then(
        () => undefined,
        (error: unknown) => {
          const reason = error instanceof Error ? error.message : String(error);
          process.stderr.write(`the trash purge pass failed; the next pass retries: ${reason}\n`);
        },
      ),
    );
  };
  pass();
  const timer = setInterval(pass, intervalMs);
  timer.unref();
  return {
    async stop(): Promise<void> {
      clearInterval(timer);
      await inFlight;
    },
  };
}
