// Numbered SQL migrations (spec 3.1 step 4). Every replica calls migrate at
// start; the advisory lock makes the second one wait and then find nothing to
// do. A migration never drops activity_events or profile_revisions.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "./pool.ts";
import { TEAM_MIGRATION_LOCK_KEY } from "./lockKeys.ts";

const MIGRATION_FILE = /^\d{3}_[a-z0-9_]+\.sql$/;
const PROTECTED_DROP = /\b(drop|truncate)\s+(table\s+)?(if\s+exists\s+)?("?public"?\.)?"?(activity_events|profile_revisions)\b/i;

export class MigrationError extends Error {
  override name = "MigrationError";
}

export async function listMigrations(dir: string): Promise<string[]> {
  const names = (await readdir(dir)).filter((name) => MIGRATION_FILE.test(name));
  return names.sort();
}

export function checkMigrationText(name: string, sql: string): void {
  if (PROTECTED_DROP.test(sql)) {
    throw new MigrationError(`migration ${name} drops activity_events or profile_revisions; that data is kept`);
  }
}

// Answers the names applied by this call, in order.
export async function migrate(db: Db, dir: string): Promise<string[]> {
  const names = await listMigrations(dir);
  return db.session(async (q) => {
    await q.query("SELECT pg_advisory_lock($1::bigint)", [TEAM_MIGRATION_LOCK_KEY]);
    try {
      await q.query(
        "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
      );
      const done = new Set(
        (await q.query<{ name: string }>("SELECT name FROM schema_migrations")).map((row) => row.name),
      );
      const applied: string[] = [];
      for (const name of names) {
        if (done.has(name)) continue;
        const sql = await readFile(join(dir, name), "utf8");
        checkMigrationText(name, sql);
        await q.query("BEGIN");
        try {
          await q.query(sql);
          await q.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
          await q.query("COMMIT");
        } catch (error) {
          await q.query("ROLLBACK");
          throw new MigrationError(`migration ${name} failed`, { cause: error });
        }
        applied.push(name);
      }
      return applied;
    } finally {
      await q.query("SELECT pg_advisory_unlock($1::bigint)", [TEAM_MIGRATION_LOCK_KEY]);
    }
  });
}
