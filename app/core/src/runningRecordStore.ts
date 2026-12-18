// The running_profiles and restore_set tables (stop-all-restore spec 2.3). Both
// live in the app database, so every UI window reads one set.

import type { LaunchDisplay, RestoreCause, RestoreSet } from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";

export interface RestoreSetRow {
  profileId: string;
  display: LaunchDisplay;
}

interface SetRow {
  profile_id: string;
  name: string;
  display: LaunchDisplay;
  cause: RestoreCause;
  saved_at: string;
}

// The session manager writes through this part only.
export interface RunningRecord {
  add(profileId: string, display: LaunchDisplay): void;
  // A live move (agent-display spec 2.7). The launch order stays. False when
  // the profile has no row.
  setDisplay(profileId: string, display: LaunchDisplay): boolean;
  remove(profileId: string): void;
}

export class RunningRecordStore implements RunningRecord {
  constructor(
    private readonly db: Db,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  add(profileId: string, display: LaunchDisplay): void {
    this.db
      .prepare(
        `INSERT INTO running_profiles (profile_id, display, launched_at) VALUES (?, ?, ?)
         ON CONFLICT (profile_id) DO UPDATE SET display = excluded.display, launched_at = excluded.launched_at`,
      )
      .run(profileId, display, this.now());
  }

  setDisplay(profileId: string, display: LaunchDisplay): boolean {
    return this.db.prepare("UPDATE running_profiles SET display = ? WHERE profile_id = ?").run(display, profileId).changes > 0;
  }

  remove(profileId: string): void {
    this.db.prepare("DELETE FROM running_profiles WHERE profile_id = ?").run(profileId);
  }

  // Replaces the set with the running rows and returns their count. No row keeps
  // the old set (D5), so a core start with no row left changes nothing.
  saveSet(cause: RestoreCause): number {
    return this.db.transaction(() => this.copyRunning(cause))();
  }

  // A core start: the rows that the last core left become the set (D4).
  saveLeftover(): number {
    return this.db.transaction(() => {
      const saved = this.copyRunning("core_stop");
      this.db.prepare("DELETE FROM running_profiles").run();
      return saved;
    })();
  }

  // Live profiles only, in launch order; null when none is left.
  read(): RestoreSet | null {
    const rows = this.db
      .prepare(
        `SELECT r.profile_id, p.name, r.display, r.cause, r.saved_at FROM restore_set r
         JOIN profiles p ON p.id = r.profile_id WHERE p.deleted_at IS NULL ORDER BY r.launched_at, r.rowid`,
      )
      .all() as SetRow[];
    const first = rows[0];
    if (!first) return null;
    return {
      savedAt: first.saved_at,
      cause: first.cause,
      profiles: rows.map((row) => ({ id: row.profile_id, name: row.name, display: row.display })),
    };
  }

  // Every row of the set, a trashed profile too, in launch order.
  rows(): RestoreSetRow[] {
    return this.db
      .prepare("SELECT profile_id AS profileId, display FROM restore_set ORDER BY launched_at, rowid")
      .all() as RestoreSetRow[];
  }

  // Returns the count of deleted rows.
  discard(): number {
    return this.db.prepare("DELETE FROM restore_set").run().changes;
  }

  // Deletes the set saved at savedAt in the transaction that runs work, such as the
  // restore batch create (D8). A throw from work keeps the set. null, with work not
  // run, when that set is gone or another set replaced it.
  consumeSet<T>(savedAt: string, work: () => T): T | null {
    return this.db.transaction(() => {
      // Every row of one set has one saved_at (copyRunning).
      const current = this.db.prepare("SELECT saved_at FROM restore_set LIMIT 1").get() as { saved_at: string } | undefined;
      if (current?.saved_at !== savedAt) return null;
      this.discard();
      return work();
    })();
  }

  private copyRunning(cause: RestoreCause): number {
    const { n } = this.db.prepare("SELECT COUNT(*) AS n FROM running_profiles").get() as { n: number };
    if (n === 0) return 0;
    this.discard();
    this.db
      .prepare(
        `INSERT INTO restore_set (profile_id, display, launched_at, cause, saved_at)
         SELECT profile_id, display, launched_at, ?, ? FROM running_profiles ORDER BY launched_at, rowid`,
      )
      .run(cause, this.now());
    return n;
  }
}
