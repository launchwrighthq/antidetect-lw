// Adds a column that a transfer store needs to a database made before the
// column existed. contracts/db/app-schema.sql does not declare these columns.

import type { Db } from "@antidetect/profiles";

function hasColumn(db: Db, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return columns.some((info) => info.name === column);
}

// A second core process can add the same column first; its ALTER then fails
// with a duplicate column, and the column is there.
export function ensureColumn(db: Db, table: string, column: string, ddl: string): void {
  if (hasColumn(db, table, column)) return;
  try {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  } catch (error) {
    if (!hasColumn(db, table, column)) throw error;
  }
}
