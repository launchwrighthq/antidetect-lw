// Gives proxy_leases the key (profile_id, rule_id) of tab-and-domain-proxy spec 2.8. SQLite
// cannot change a primary key in place, so the step moves every row into a new table. A row
// of before belongs to the profile proxy, which has rule_id ''.

import type { Db } from "./db.ts";

const OLD_TABLE = "proxy_leases_before_rules";

function columnNames(db: Db, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((column) => column.name);
}

function needsRuleKey(db: Db): boolean {
  const columns = columnNames(db, "proxy_leases");
  return columns.length > 0 && !columns.includes("rule_id");
}

// schema is app-schema.sql. Its IF NOT EXISTS statements make the new table in the same
// transaction, so a failure leaves the old table as it was.
export function migrateProxyLeases(db: Db, schema: string): void {
  if (!needsRuleKey(db)) return;
  const move = db.transaction(() => {
    // A second core can finish the step between the check above and this lock.
    if (!needsRuleKey(db)) return;
    db.exec(`ALTER TABLE proxy_leases RENAME TO ${OLD_TABLE}`);
    db.exec(schema);
    const added = new Set(columnNames(db, "proxy_leases"));
    const shared = columnNames(db, OLD_TABLE).filter((column) => added.has(column)).join(", ");
    db.exec(`INSERT INTO proxy_leases (${shared}) SELECT ${shared} FROM ${OLD_TABLE}`);
    db.exec(`DROP TABLE ${OLD_TABLE}`);
  });
  // A row whose profile is gone moves too: the step drops no lease.
  db.pragma("foreign_keys = OFF");
  try {
    move.immediate();
  } finally {
    db.pragma("foreign_keys = ON");
  }
}
