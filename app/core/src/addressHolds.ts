// The provider address that each lease slot holds: one row per profile proxy or proxy rule.
// The holder count of an address spans every account, because sites link accounts by IP.

import { randomInt } from "node:crypto";
import type { Db } from "@antidetect/profiles";
import type { AddressKey } from "@antidetect/proxy";
import { unprocessable } from "./errors.ts";

// The holds of the candidates of a refused claim, for its message.
export interface HoldCounts {
  leases: number;
  addresses: number;
  cap: number;
}

export interface AddressHolder {
  profileId: string;
  ruleId: string;
  claimedAt: string;
}

interface CountRow {
  host: string;
  port: number;
  holders: number;
}

interface HolderRow {
  profile_id: string;
  rule_id: string;
  claimed_at: string;
}

function addressOf(key: AddressKey): string {
  return `${key.host}:${key.port}`;
}

export class AddressHolds {
  constructor(private readonly db: Db) {}

  holderCounts(): Map<string, number> {
    return this.countsWithout(null, null);
  }

  // One BEGIN IMMEDIATE transaction, so two picks at once, in one process or two, never take
  // one address past the cap. The hold of the picking slot does not count against it.
  claim(
    profileId: string,
    ruleId: string,
    candidates: readonly AddressKey[],
    cap: number,
    describe: (counts: HoldCounts) => string,
  ): AddressKey {
    const pick = this.db.transaction((): AddressKey => {
      const counts = this.countsWithout(profileId, ruleId);
      const holdersOf = (key: AddressKey): number => counts.get(addressOf(key)) ?? 0;
      const free = candidates.filter((key) => holdersOf(key) < cap);
      if (free.length === 0) {
        const leases = candidates.reduce((sum, key) => sum + holdersOf(key), 0);
        throw unprocessable(describe({ leases, addresses: candidates.length, cap }));
      }
      // The slot keeps the address it already holds, such as a restored hold with no lease row.
      const own = this.holdOf(profileId, ruleId);
      const kept = own === null ? undefined : free.find((key) => addressOf(key) === addressOf(own));
      if (kept) return kept;
      const fewest = Math.min(...free.map(holdersOf));
      const ties = free.filter((key) => holdersOf(key) === fewest);
      const chosen = ties[randomInt(ties.length)]!;
      this.set(profileId, ruleId, chosen);
      return chosen;
    });
    return pick.immediate();
  }

  // Upserts the hold. The same address keeps its claimed_at, which decides who keeps a shared one.
  set(profileId: string, ruleId: string, key: AddressKey, claimedAt: string = new Date().toISOString()): void {
    this.db
      .prepare(
        `INSERT INTO proxy_address_holds (profile_id, rule_id, host, port, claimed_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(profile_id, rule_id) DO UPDATE SET
           claimed_at = CASE WHEN host = excluded.host AND port = excluded.port THEN claimed_at ELSE excluded.claimed_at END,
           host = excluded.host, port = excluded.port`,
      )
      .run(profileId, ruleId, key.host, key.port, claimedAt);
  }

  release(profileId: string, ruleId: string): void {
    this.db.prepare("DELETE FROM proxy_address_holds WHERE profile_id = ? AND rule_id = ?").run(profileId, ruleId);
  }

  // The hold of one rule goes to another, which loses its own.
  move(profileId: string, fromRule: string, toRule: string): void {
    this.db.transaction(() => {
      this.release(profileId, toRule);
      this.db.prepare("UPDATE proxy_address_holds SET rule_id = ? WHERE profile_id = ? AND rule_id = ?").run(toRule, profileId, fromRule);
    })();
  }

  holdOf(profileId: string, ruleId: string): AddressKey | null {
    const row = this.db.prepare("SELECT host, port FROM proxy_address_holds WHERE profile_id = ? AND rule_id = ?").get(profileId, ruleId) as
      | AddressKey
      | undefined;
    return row ?? null;
  }

  // Oldest claim first.
  holdersOf(key: AddressKey): AddressHolder[] {
    const rows = this.db
      .prepare(
        "SELECT profile_id, rule_id, claimed_at FROM proxy_address_holds WHERE host = ? AND port = ? ORDER BY claimed_at, profile_id, rule_id",
      )
      .all(key.host, key.port) as HolderRow[];
    return rows.map((row) => ({ profileId: row.profile_id, ruleId: row.rule_id, claimedAt: row.claimed_at }));
  }

  // One hold per Webshare lease row, claimed at its acquired_at. A hold with no lease row stays:
  // a restore brings holds without leases. It changes no lease row.
  seedFromLeases(): void {
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO proxy_address_holds (profile_id, rule_id, host, port, claimed_at)
           SELECT l.profile_id, l.rule_id, l.host, l.port, l.acquired_at FROM proxy_leases l
           JOIN proxies p ON p.id = CASE WHEN l.rule_id = ''
             THEN (SELECT proxy_id FROM profiles WHERE id = l.profile_id)
             ELSE (SELECT proxy_id FROM proxy_rules WHERE profile_id = l.profile_id AND id = l.rule_id) END
           WHERE p.source = 'provider' AND json_extract(p.source_json, '$.provider') = 'webshare'`,
        )
        .run();
    })();
  }

  private countsWithout(profileId: string | null, ruleId: string | null): Map<string, number> {
    const rows = this.db
      .prepare(
        `SELECT host, port, COUNT(*) AS holders FROM proxy_address_holds
         WHERE NOT (profile_id IS ? AND rule_id IS ?) GROUP BY host, port`,
      )
      .all(profileId, ruleId) as CountRow[];
    return new Map(rows.map((row) => [addressOf(row), row.holders]));
  }
}
