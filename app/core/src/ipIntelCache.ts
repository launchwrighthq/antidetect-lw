// The ip_intel_cache rows of the app database (spec D42). Every replica reads
// the same table, so the free sources see at most one lookup per IP per 24
// hours. A lookup first claims the row in one statement; a replica that loses
// the claim returns null and does not call the sources. A lookup where every
// source failed releases the claim, so the next check tries again.

import type { Db } from "@antidetect/profiles";
import type { IpIntel } from "@antidetect/contracts";

export const INTEL_TTL_MS = 24 * 60 * 60 * 1000;
// A claim with no saved result after this long belongs to a lookup that died.
export const INTEL_CLAIM_LEASE_MS = 60 * 1000;

export type IntelFetch = (ip: string) => Promise<IpIntel>;

interface CacheRow {
  intel_json: string | null;
  fetched_at: string;
}

export class IpIntelCache {
  constructor(
    private readonly db: Db,
    private readonly fetchIntel: IntelFetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async intelFor(ip: string): Promise<IpIntel | null> {
    const fresh = this.fresh(ip);
    if (fresh) return fresh;
    if (!this.claim(ip)) return null;
    let intel: IpIntel;
    try {
      intel = await this.fetchIntel(ip);
    } catch (error) {
      this.release(ip);
      throw error;
    }
    if (intel.sources.some((source) => source.ok)) this.save(ip, intel);
    else this.release(ip);
    return intel;
  }

  private fresh(ip: string): IpIntel | null {
    const row = this.db.prepare("SELECT intel_json, fetched_at FROM ip_intel_cache WHERE ip = ?").get(ip) as
      | CacheRow
      | undefined;
    if (!row?.intel_json) return null;
    if (this.now().getTime() - Date.parse(row.fetched_at) >= INTEL_TTL_MS) return null;
    return JSON.parse(row.intel_json) as IpIntel;
  }

  // One atomic upsert: it wins on a new IP, an expired row, or a dead claim.
  private claim(ip: string): boolean {
    const now = this.now().getTime();
    const result = this.db
      .prepare(
        `INSERT INTO ip_intel_cache (ip, intel_json, fetched_at) VALUES (@ip, NULL, @now)
         ON CONFLICT(ip) DO UPDATE SET intel_json = NULL, fetched_at = excluded.fetched_at
         WHERE ip_intel_cache.fetched_at <= @expired
            OR (ip_intel_cache.intel_json IS NULL AND ip_intel_cache.fetched_at < @dead)`,
      )
      .run({
        ip,
        now: new Date(now).toISOString(),
        expired: new Date(now - INTEL_TTL_MS).toISOString(),
        dead: new Date(now - INTEL_CLAIM_LEASE_MS).toISOString(),
      });
    return result.changes === 1;
  }

  private save(ip: string, intel: IpIntel): void {
    this.db.prepare("UPDATE ip_intel_cache SET intel_json = ? WHERE ip = ?").run(JSON.stringify(intel), ip);
  }

  private release(ip: string): void {
    this.db.prepare("DELETE FROM ip_intel_cache WHERE ip = ? AND intel_json IS NULL").run(ip);
  }
}
