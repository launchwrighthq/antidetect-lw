// The app.db rows that name a file in the data folder by its absolute path (public
// open-source spec 2.3, R3). After the folder move, a path under the old folder
// becomes the same path under the new folder. The step runs on every start, so a
// start that stopped between the move and this step repairs the rows next time.

import { existsSync } from "node:fs";
import { join, sep } from "node:path";
import Database from "better-sqlite3";

interface PathColumn {
  table: string;
  column: string;
  filter?: string;
}

// host_capabilities is a cache keyed by engine_path: OR IGNORE keeps the row
// that already names the new path.
const PATH_COLUMNS: readonly PathColumn[] = [
  { table: "profiles", column: "user_data_dir" },
  { table: "profile_backups", column: "path" },
  { table: "transfer_jobs", column: "path" },
  { table: "host_capabilities", column: "engine_path" },
  { table: "settings", column: "value", filter: "key IN ('backupFolder', 'exportFolder')" },
];

function repointStatement({ table, column, filter }: PathColumn): string {
  const underOld = `(${column} = @oldDir OR substr(${column}, 1, length(@oldDir) + 1) = @oldDir || @sep)`;
  const where = filter ? `${underOld} AND ${filter}` : underOld;
  return `UPDATE OR IGNORE ${table} SET ${column} = @newDir || substr(${column}, length(@oldDir) + 1) WHERE ${where}`;
}

// Returns the number of rows it changed. A data folder with no app.db changes nothing.
export function repointDataFolderPaths(newDir: string, oldDir: string): number {
  const dbPath = join(newDir, "app.db");
  if (!existsSync(dbPath)) return 0;
  const db = new Database(dbPath);
  try {
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[]);
    const params = { oldDir, newDir, sep };
    return db.transaction(() =>
      PATH_COLUMNS.filter((entry) => tables.has(entry.table)).reduce(
        (changed, entry) => changed + db.prepare(repointStatement(entry)).run(params).changes,
        0,
      ),
    )();
  } finally {
    db.close();
  }
}
