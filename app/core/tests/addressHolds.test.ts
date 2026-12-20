// The holds store: a claim takes the address with the fewest holders below the cap, the
// slot's own hold does not count, two connections to one database see each other's holds,
// and a refused claim says why.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { AddressHolds } from "../src/addressHolds.ts";
import { HttpError } from "../src/errors.ts";

const A = { host: "198.51.100.1", port: 6000 };
const B = { host: "198.51.100.2", port: 6000 };
const describeCounts = (counts: { leases: number; addresses: number; cap: number }) =>
  `${counts.leases} leases hold ${counts.addresses} addresses at ${counts.cap} per address`;

let dir: string;
let first: Db;
let second: Db;
let ids: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-holds-"));
  first = openDatabase(join(dir, "app.db"));
  second = openDatabase(join(dir, "app.db"));
  const profiles = new SqliteProfileStore({ db: first, dataRoot: dir });
  ids = [];
  for (const name of ["P1", "P2", "P3", "P4"]) ids.push((await profiles.create({ name, deviceProfileId: "dev" })).id);
});

afterEach(async () => {
  first.close();
  second.close();
  await rm(dir, { recursive: true, force: true });
});

describe("address holds", () => {
  it("never puts two slots of two connections on one address at cap 1, and refuses the third", () => {
    const one = new AddressHolds(first);
    const two = new AddressHolds(second);
    const picked = [one.claim(ids[0]!, "", [A, B], 1, describeCounts), two.claim(ids[1]!, "", [A, B], 1, describeCounts)];
    expect(new Set(picked.map((key) => key.host)).size).toBe(2);
    let refused: unknown;
    try {
      one.claim(ids[2]!, "", [A, B], 1, describeCounts);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(HttpError);
    expect((refused as HttpError).message).toBe("2 leases hold 2 addresses at 1 per address");
  });

  it("does not count the claiming slot, and keeps claimed_at for the same address", () => {
    const holds = new AddressHolds(first);
    holds.set(ids[0]!, "", A, "2026-01-01T00:00:00.000Z");
    expect(holds.claim(ids[0]!, "", [A], 1, describeCounts)).toEqual(A);
    expect(holds.holdersOf(A)).toEqual([{ profileId: ids[0], ruleId: "", claimedAt: "2026-01-01T00:00:00.000Z" }]);
    holds.set(ids[0]!, "", B, "2026-01-05T00:00:00.000Z");
    expect(holds.holdersOf(B)[0]!.claimedAt).toBe("2026-01-05T00:00:00.000Z");
    expect(holds.holdersOf(A)).toEqual([]);
  });

  it("keeps the address the slot already holds while it is below the cap", () => {
    const holds = new AddressHolds(first);
    holds.set(ids[1]!, "", A);
    holds.set(ids[0]!, "", B, "2026-01-01T00:00:00.000Z");
    expect(holds.claim(ids[0]!, "", [A, B], 2, describeCounts)).toEqual(B);
    expect(holds.holdersOf(B)).toEqual([{ profileId: ids[0], ruleId: "", claimedAt: "2026-01-01T00:00:00.000Z" }]);
  });

  it("picks the address with the fewest holders, and counts a rule slot apart", () => {
    const holds = new AddressHolds(first);
    holds.set(ids[0]!, "", A);
    holds.set(ids[0]!, "rule-1", A);
    holds.set(ids[1]!, "", B);
    expect(holds.claim(ids[2]!, "", [A, B], 3, describeCounts)).toEqual(B);
    expect(holds.holderCounts()).toEqual(new Map([["198.51.100.1:6000", 2], ["198.51.100.2:6000", 2]]));
    holds.move(ids[0]!, "rule-1", "rule-2");
    expect(holds.holdersOf(A).map((holder) => holder.ruleId).sort()).toEqual(["", "rule-2"]);
    holds.release(ids[0]!, "rule-2");
    expect(holds.holdersOf(A)).toHaveLength(1);
  });
});
