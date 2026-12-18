// The check of a SQLite file in a live copy (live-backup spec 2.3, D2). The
// copy sits in a staging folder that no process writes, with its -wal and
// -journal siblings beside it.

import { open } from "node:fs/promises";
import Database from "better-sqlite3";

const SQLITE_MAGIC = Buffer.from("SQLite format 3\0", "latin1");

export async function isSqliteFile(path: string): Promise<boolean> {
  const handle = await open(path, "r");
  try {
    const head = Buffer.alloc(SQLITE_MAGIC.length);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return bytesRead === head.length && head.equals(SQLITE_MAGIC);
  } finally {
    await handle.close();
  }
}

// null when PRAGMA quick_check answers ok, else what failed. An open that
// fails, such as a hot journal that a read-only open cannot roll back, fails
// the check too.
export function quickCheck(path: string): string | null {
  let db: Database.Database | null = null;
  try {
    db = new Database(path, { readonly: true, fileMustExist: true });
    const result = db.pragma("quick_check", { simple: true });
    return result === "ok" ? null : String(result);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    db?.close();
  }
}
