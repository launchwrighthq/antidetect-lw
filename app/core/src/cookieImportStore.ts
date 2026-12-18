// The cookie imports of a profile (cookie spec 2.5, 3.1): the cookie_imports
// rows and the pending payload in the keychain under cookie-import/<profileId>.
// A row holds the mode, the format, the counts and the report, never a value.
// A claim moves pending to applying in one transaction, so a second replica
// that launches the same profile finds nothing to apply.

import { randomUUID } from "node:crypto";
import type { Db } from "@antidetect/profiles";
import type { KeychainStore } from "@antidetect/proxy";
import { parseCookieFile, type CookieImportReport, type CookieInput, type PendingCookieImport } from "@antidetect/contracts";
import { cookieImportKey } from "./transfer/pendingCookieImport.ts";

export { cookieImportKey };

type ImportState = "pending" | "applying" | "applied" | "cancelled" | "failed";

interface ImportRow {
  id: string;
  profile_id: string;
  created_at: string;
  format: PendingCookieImport["format"];
  mode: PendingCookieImport["mode"];
  state: ImportState;
  counts_json: string | null;
  report_json: string | null;
}

// The pending report has status ready for each cookie in the payload, in order.
export interface ClaimedCookieImport {
  id: string;
  profileId: string;
  report: CookieImportReport;
  cookies: CookieInput[];
}

function countsOf(report: CookieImportReport): Record<string, number> {
  const { warnings: _warnings, ...counts } = report.summary;
  return counts;
}

// A restore row (transfer/pendingCookieImport.ts) counts "accepted", not "ready".
function pendingDto(row: ImportRow): PendingCookieImport {
  const counts = JSON.parse(row.counts_json ?? "{}") as Record<string, number>;
  return {
    id: row.id,
    createdAt: row.created_at,
    format: row.format,
    mode: row.mode,
    ready: counts.ready ?? counts.accepted ?? 0,
    skipped: counts.skipped ?? 0,
  };
}

// A restore queues the archive's cookies.json entries with no report
// (profile-backup-transfer 2.6). The codec reads them, and each entry it
// accepts is ready, in order.
function restoredImport(row: ImportRow, payload: string): { report: CookieImportReport; cookies: CookieInput[] } {
  const entries = parseCookieFile(payload, "json").entries;
  const cookies = entries.flatMap((entry) => (entry.cookie ? [entry.cookie] : []));
  const report: CookieImportReport = {
    state: "pending",
    format: row.format,
    mode: row.mode,
    entries: entries.map(({ index, name, domain, path, cookie, skip }) =>
      cookie ? { index, name, domain, path, status: "ready" } : { index, name, domain, path, status: "skipped", reason: skip },
    ),
    summary: { ready: cookies.length, written: 0, refused: 0, skipped: entries.length - cookies.length, evicted: 0, warnings: [] },
  };
  return { report, cookies };
}

export class CookieImportStore {
  constructor(
    private readonly db: Db,
    private readonly keychain: KeychainStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // A second queue replaces the pending one: the old row is cancelled and the
  // keychain entry holds the new payload.
  async queue(profileId: string, report: CookieImportReport, cookies: CookieInput[]): Promise<PendingCookieImport> {
    await this.keychain.set(cookieImportKey(profileId), JSON.stringify(cookies));
    const id = randomUUID();
    this.db.transaction(() => {
      this.db
        .prepare("UPDATE cookie_imports SET state = 'cancelled' WHERE profile_id = ? AND state = 'pending'")
        .run(profileId);
      this.insert(id, profileId, "pending", report);
    })();
    return pendingDto(this.row(id));
  }

  pending(profileId: string): PendingCookieImport | null {
    const row = this.db
      .prepare("SELECT * FROM cookie_imports WHERE profile_id = ? AND state = 'pending' ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get(profileId) as ImportRow | undefined;
    return row ? pendingDto(row) : null;
  }

  lastApplied(profileId: string): CookieImportReport | null {
    const row = this.db
      .prepare(
        "SELECT * FROM cookie_imports WHERE profile_id = ? AND state = 'applied' AND report_json IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT 1",
      )
      .get(profileId) as ImportRow | undefined;
    return row?.report_json ? (JSON.parse(row.report_json) as CookieImportReport) : null;
  }

  // null when no row is pending, or when another replica claimed it first. A
  // pending row whose payload is gone is marked failed and gives null.
  async claim(profileId: string): Promise<ClaimedCookieImport | null> {
    const row = this.db.transaction((): ImportRow | undefined => {
      const found = this.db
        .prepare("SELECT * FROM cookie_imports WHERE profile_id = ? AND state = 'pending' ORDER BY created_at DESC, rowid DESC LIMIT 1")
        .get(profileId) as ImportRow | undefined;
      if (!found) return undefined;
      const changed = this.db
        .prepare("UPDATE cookie_imports SET state = 'applying' WHERE id = ? AND state = 'pending'")
        .run(found.id).changes;
      return changed === 1 ? found : undefined;
    }).immediate();
    if (!row) return null;
    const payload = await this.keychain.get(cookieImportKey(profileId));
    if (payload === null) {
      this.setState(row.id, "failed", "applying");
      process.stderr.write(`cookie import ${row.id} of profile ${profileId} has no keychain payload; it is marked failed\n`);
      return null;
    }
    if (row.report_json === null) return { id: row.id, profileId, ...restoredImport(row, payload) };
    return {
      id: row.id,
      profileId,
      report: JSON.parse(row.report_json) as CookieImportReport,
      cookies: JSON.parse(payload) as CookieInput[],
    };
  }

  release(id: string): void {
    this.setState(id, "pending", "applying");
  }

  async finish(claim: ClaimedCookieImport, report: CookieImportReport): Promise<void> {
    this.db
      .prepare("UPDATE cookie_imports SET state = 'applied', counts_json = ?, report_json = ? WHERE id = ? AND state = 'applying'")
      .run(JSON.stringify(countsOf(report)), JSON.stringify(report), claim.id);
    await this.keychain.remove(cookieImportKey(claim.profileId));
  }

  // The engine applied the payload, but the core has no report for it.
  async fail(claim: ClaimedCookieImport): Promise<void> {
    this.setState(claim.id, "failed", "applying");
    await this.keychain.remove(cookieImportKey(claim.profileId));
  }

  // true when a pending import was cancelled.
  async cancel(profileId: string): Promise<boolean> {
    const changed = this.db
      .prepare("UPDATE cookie_imports SET state = 'cancelled' WHERE profile_id = ? AND state = 'pending'")
      .run(profileId).changes;
    await this.keychain.remove(cookieImportKey(profileId));
    return changed > 0;
  }

  async removeForProfile(profileId: string): Promise<void> {
    await this.keychain.remove(cookieImportKey(profileId));
    this.db.prepare("DELETE FROM cookie_imports WHERE profile_id = ?").run(profileId);
  }

  recordLive(profileId: string, report: CookieImportReport): void {
    this.insert(randomUUID(), profileId, "applied", report);
  }

  private insert(id: string, profileId: string, state: ImportState, report: CookieImportReport): void {
    this.db
      .prepare(
        `INSERT INTO cookie_imports (id, profile_id, created_at, format, mode, state, counts_json, report_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        profileId,
        this.now().toISOString(),
        report.format,
        report.mode,
        state,
        JSON.stringify(countsOf(report)),
        JSON.stringify(report),
      );
  }

  private row(id: string): ImportRow {
    const row = this.db.prepare("SELECT * FROM cookie_imports WHERE id = ?").get(id) as ImportRow | undefined;
    if (!row) throw new Error(`cookie import ${id} is not in the database`);
    return row;
  }

  private setState(id: string, state: ImportState, from: ImportState): void {
    this.db.prepare("UPDATE cookie_imports SET state = ? WHERE id = ? AND state = ?").run(state, id, from);
  }
}
