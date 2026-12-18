// Scheduled backups of profile-backup-transfer spec 2.14 (D13). Each tick
// lists the non-ephemeral profiles whose newest backup is older than the
// interval. A stopped profile with no launch since that backup is skipped as
// unchanged. The core claims backup_slots (profile, slot) with INSERT OR
// IGNORE, and only the winner runs. A running profile backs up live
// (live-backup spec D5); a stopped one backs up in place under whileIdle.

import type { BrowserProfile, Db, ProfileStore } from "@antidetect/profiles";
import type { SessionManager } from "../sessionManager.ts";
import type { SettingsStore } from "../settingsStore.ts";
import type { BackupService } from "./backupService.ts";

const HOUR_MS = 3_600_000;

// busy: a launch in flight or another hold of a stopped profile won the race.
export type SkipReason = "unchanged" | "claimed" | "busy";

export interface TickReport {
  ran: string[];
  failed: string[];
  skipped: Array<{ profileId: string; reason: SkipReason }>;
}

export interface BackupSchedulerDeps {
  db: Db;
  profiles: Pick<ProfileStore, "list" | "get">;
  sessions: Pick<SessionManager, "get" | "whileIdle">;
  backups: Pick<BackupService, "backUpHeld" | "backUpLive" | "newestAt">;
  settings: Pick<SettingsStore, "backupSettings">;
  clock: () => Date;
  tickMs?: number;
}

export interface BackupScheduler {
  start(): void;
  stop(): void;
  tick(): Promise<TickReport>;
  onProfileStopped(profileId: string): void;
}

type Due = { kind: "due"; slot: number } | { kind: "skip"; reason: SkipReason } | { kind: "not-due" };

export function createBackupScheduler(deps: BackupSchedulerDeps): BackupScheduler {
  const tickMs = deps.tickMs ?? 60_000;
  let timer: NodeJS.Timeout | null = null;
  let ticking = false;
  // One backup at a time per core: every run joins this chain. Each caller
  // handles the error of its own run, so the chain only orders them.
  let chain: Promise<unknown> = Promise.resolve();

  function serial<T>(work: () => Promise<T>): Promise<T> {
    const run = chain.then(work);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function dueState(profile: BrowserProfile, intervalHours: number): Due {
    const now = deps.clock().getTime();
    const newest = deps.backups.newestAt(profile.id);
    if (newest !== null && now - Date.parse(newest) < intervalHours * HOUR_MS) return { kind: "not-due" };
    // A running browser changes its files, so a running profile is never unchanged.
    const running = deps.sessions.get(profile.id) !== undefined;
    if (newest !== null && !running && (!profile.lastLaunchedAt || profile.lastLaunchedAt <= newest)) {
      return { kind: "skip", reason: "unchanged" };
    }
    return { kind: "due", slot: Math.floor(now / HOUR_MS / intervalHours) };
  }

  function claim(profileId: string, slot: number): boolean {
    const result = deps.db
      .prepare("INSERT OR IGNORE INTO backup_slots (profile_id, slot, claimed_at) VALUES (?, ?, ?)")
      .run(profileId, slot, deps.clock().toISOString());
    return result.changes === 1;
  }

  function release(profileId: string, slot: number): void {
    deps.db.prepare("DELETE FROM backup_slots WHERE profile_id = ? AND slot = ?").run(profileId, slot);
  }

  function record(profileId: string, slot: number, outcome: string): void {
    deps.db.prepare("UPDATE backup_slots SET outcome = ? WHERE profile_id = ? AND slot = ?").run(outcome, profileId, slot);
  }

  // The failure of one backup, or null when it is done. The caller records it
  // in the slot outcome and the tick report.
  async function failureOf(work: () => Promise<unknown>): Promise<string | null> {
    try {
      await work();
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  // held is false, with no backup run, when whileIdle refused a stopped profile.
  async function backUp(profileId: string): Promise<{ held: boolean; failure: string | null }> {
    if (deps.sessions.get(profileId)) {
      return { held: true, failure: await failureOf(() => deps.backups.backUpLive(profileId, "scheduled")) };
    }
    let failure: string | null = null;
    const held = await deps.sessions.whileIdle(
      profileId,
      async () => {
        failure = await failureOf(() => deps.backups.backUpHeld(profileId, "scheduled"));
      },
      "backup",
    );
    return { held, failure };
  }

  async function runOne(profile: BrowserProfile, intervalHours: number, report: TickReport): Promise<void> {
    const due = dueState(profile, intervalHours);
    if (due.kind === "not-due") return;
    if (due.kind === "skip") {
      report.skipped.push({ profileId: profile.id, reason: due.reason });
      return;
    }
    if (!claim(profile.id, due.slot)) {
      report.skipped.push({ profileId: profile.id, reason: "claimed" });
      return;
    }
    const { held, failure } = await backUp(profile.id);
    if (!held) {
      // The slot stays free for the next tick.
      release(profile.id, due.slot);
      report.skipped.push({ profileId: profile.id, reason: "busy" });
      return;
    }
    record(profile.id, due.slot, failure === null ? "done" : `failed: ${failure}`);
    (failure === null ? report.ran : report.failed).push(profile.id);
  }

  async function tick(): Promise<TickReport> {
    const report: TickReport = { ran: [], failed: [], skipped: [] };
    const settings = deps.settings.backupSettings();
    if (!settings.backupsEnabled) return report;
    const profiles = await deps.profiles.list({ ephemeral: false });
    await serial(async () => {
      for (const profile of profiles) await runOne(profile, settings.backupIntervalHours, report);
    });
    return report;
  }

  function onProfileStopped(profileId: string): void {
    const settings = deps.settings.backupSettings();
    if (!settings.backupsEnabled) return;
    void serial(async () => {
      const profile = await deps.profiles.get(profileId);
      if (!profile || profile.ephemeral) return;
      await runOne(profile, settings.backupIntervalHours, { ran: [], failed: [], skipped: [] });
    }).catch((error: unknown) => {
      process.stderr.write(`backup of profile ${profileId} after its stop failed: ${error instanceof Error ? error.message : String(error)}\n`);
    });
  }

  return {
    // Every core process runs this timer. It needs no leader lock: the slot
    // claim in backup_slots lets one process run each backup (instance-agnostic).
    start(): void {
      if (timer) return;
      timer = setInterval(() => {
        if (ticking) return;
        ticking = true;
        tick()
          .catch((error: unknown) => {
            process.stderr.write(`backup schedule tick failed: ${error instanceof Error ? error.message : String(error)}\n`);
          })
          .finally(() => {
            ticking = false;
          });
      }, tickMs);
      timer.unref();
    },
    stop(): void {
      if (timer) clearInterval(timer);
      timer = null;
    },
    tick,
    onProfileStopped,
  };
}
