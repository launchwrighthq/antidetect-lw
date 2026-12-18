// The SQLite layer over the app schema. openDatabase opens the file, turns on
// foreign keys and WAL, and applies contracts/db/app-schema.sql. The schema uses
// CREATE TABLE IF NOT EXISTS, so an existing database keeps its rows and a
// migration never drops the profile table (spec section 3.1). The lease step of
// proxyLeaseMigration.ts runs first: it changes a primary key, which
// addMissingColumns cannot. The step of organisationMigration.ts runs last.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import Database from "better-sqlite3";
import { migrateOrganisation } from "./organisationMigration.ts";
import { migrateProxyLeases } from "./proxyLeaseMigration.ts";

export type Db = Database.Database;

const requireFromHere = createRequire(import.meta.url);

export function readAppSchemaSql(): string {
  const schemaPath = requireFromHere.resolve("@antidetect/contracts/db/app-schema.sql");
  return readFileSync(schemaPath, "utf8");
}

export function openDatabase(dbPath: string): Db {
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  const schema = readAppSchemaSql();
  migrateProxyLeases(db, schema);
  db.exec(schema);
  addMissingColumns(db, schema);
  migrateOrganisation(db);
  return db;
}

interface ColumnInfo {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

// CREATE TABLE IF NOT EXISTS skips an existing table, so a column the schema
// gained after a release never reaches an older database by itself. Load the
// schema into memory and add each column the file lacks with ALTER TABLE.
export function addMissingColumns(db: Db, schema: string): void {
  const reference = new Database(":memory:");
  try {
    reference.exec(schema);
    const tables = reference
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[];
    for (const { name: table } of tables) {
      const present = new Set(columnsOf(db, table).map((column) => column.name));
      for (const column of columnsOf(reference, table)) {
        if (!present.has(column.name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${columnDdl(table, column)}`);
      }
    }
  } finally {
    reference.close();
  }
}

function columnsOf(db: Db, table: string): ColumnInfo[] {
  return db.prepare(`PRAGMA table_info(${table})`).all() as ColumnInfo[];
}

// SQLite adds a NOT NULL column to a table with rows only when it has a
// default, and never adds a primary key column.
function columnDdl(table: string, column: ColumnInfo): string {
  if (column.pk > 0 || (column.notnull === 1 && column.dflt_value === null)) {
    throw new Error(
      `the database lacks ${table}.${column.name}, which the schema declares as a primary key or NOT NULL with no default; ` +
        "move the old database aside so the core creates a fresh one, or add a default to the schema",
    );
  }
  const notNull = column.notnull === 1 ? " NOT NULL" : "";
  const fallback = column.dflt_value !== null ? ` DEFAULT ${column.dflt_value}` : "";
  return `${column.name} ${column.type}${notNull}${fallback}`;
}
