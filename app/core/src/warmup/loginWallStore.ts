// The warmup_login_walls table (spec 3.5 "Site lists rot", row M1): per list
// site host, the sessions in a row that met a login wall there. The events of
// warmup_events go after 30 days, so the count lives in its own rows. Each
// write is one upsert, so two cores that end sessions at once lose no count.

import type { Db } from "@antidetect/profiles";

export interface SessionLoginWalls {
  // List site hosts where the session met a login wall.
  walled: readonly string[];
  // List site hosts the session reached with no wall.
  clear: readonly string[];
}

export class WarmupLoginWallStore {
  constructor(private readonly db: Db) {}

  // A host in both sets counts as walled.
  recordSession(hosts: SessionLoginWalls, at: string): void {
    const walled = new Set(hosts.walled);
    const clear = hosts.clear.filter((host) => !walled.has(host));
    const bump = this.db.prepare(
      `INSERT INTO warmup_login_walls (host, streak, updated_at) VALUES (?, 1, ?)
       ON CONFLICT(host) DO UPDATE SET streak = streak + 1, updated_at = excluded.updated_at`,
    );
    const reset = this.db.prepare("UPDATE warmup_login_walls SET streak = 0, updated_at = ? WHERE host = ? AND streak > 0");
    this.db.transaction(() => {
      for (const host of walled) bump.run(host, at);
      for (const host of clear) reset.run(at, host);
    })();
  }

  // The hosts with a streak of minSessions or more.
  streaks(minSessions: number): Map<string, number> {
    const rows = this.db.prepare("SELECT host, streak FROM warmup_login_walls WHERE streak >= ?").all(minSessions) as Array<{ host: string; streak: number }>;
    return new Map(rows.map((row) => [row.host, row.streak]));
  }
}
