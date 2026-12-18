// Spec 3.1 step 4 and D15 plumbing: parallel migrate runs apply each file
// once, a drop of protected data is refused, and a scheduled job runs once
// per interval across two replicas.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ServerConfig } from "../../src/config.ts";
import { MIGRATIONS_DIR } from "../../src/app.ts";
import { checkMigrationText, listMigrations, migrate } from "../../src/db/migrate.ts";
import { openDb, type Db } from "../../src/db/pool.ts";
import { startScheduler, type ScheduledJob } from "../../src/scheduler.ts";
import type { ServerContext } from "../../src/context.ts";
import { freshTeamConfig } from "../support/testStack.ts";

let config: ServerConfig;
const dbs: Db[] = [];

beforeAll(async () => {
  config = await freshTeamConfig();
});
afterAll(async () => {
  await Promise.all(dbs.map((db) => db.close()));
});

function open(): Db {
  const db = openDb(config.databaseUrl);
  dbs.push(db);
  return db;
}

describe("migrations", () => {
  it("applies every file once when two replicas migrate at the same time", async () => {
    const results = await Promise.all([migrate(open(), MIGRATIONS_DIR), migrate(open(), MIGRATIONS_DIR)]);
    const names = await listMigrations(MIGRATIONS_DIR);
    expect(names[0]).toBe("001_accounts.sql");
    expect([...results[0], ...results[1]].sort()).toEqual(names);
    expect(await migrate(open(), MIGRATIONS_DIR)).toEqual([]);
  });

  it("refuses a migration that drops activity_events or profile_revisions", async () => {
    expect(() => checkMigrationText("009_x.sql", "DROP TABLE IF EXISTS activity_events;")).toThrow(/kept/);
    expect(() => checkMigrationText("009_x.sql", "truncate profile_revisions")).toThrow(/kept/);
    const dir = await mkdtemp(join(tmpdir(), "team-migrations-"));
    await writeFile(join(dir, "001_bad.sql"), "CREATE TABLE t1 (x int); DROP TABLE profile_revisions;");
    await expect(migrate(open(), dir)).rejects.toThrow(/kept/);
  });
});

describe("scheduler", () => {
  it("runs a job on one replica per interval", async () => {
    const db = open();
    let clock = new Date("2026-11-23T10:00:00Z");
    const runs: string[] = [];
    const job = (replica: string): ScheduledJob => ({
      name: "count",
      run: async () => {
        runs.push(replica);
      },
    });
    const ctx = (replicaId: string): ServerContext =>
      ({ db, replicaId, now: () => clock, config, store: null as never }) satisfies ServerContext;
    const interval = 600_000;
    const a = startScheduler(ctx("a"), [job("a")], interval);
    const b = startScheduler(ctx("b"), [job("b")], interval);
    try {
      await Promise.all([a.runOnce(), b.runOnce()]);
      await Promise.all([a.runOnce(), b.runOnce()]);
      expect(runs).toHaveLength(1);
      clock = new Date(clock.getTime() + interval);
      await Promise.all([b.runOnce(), a.runOnce()]);
      expect(runs).toHaveLength(2);
    } finally {
      await Promise.all([a.stop(), b.stop()]);
    }
  });
});
