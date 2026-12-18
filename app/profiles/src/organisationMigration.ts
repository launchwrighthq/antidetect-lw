// The post-column step of openDatabase (organisation spec 2.2). It runs after
// addMissingColumns, so status_id, deleted_at and groups.is_default exist on an
// older database. Each statement is idempotent: a second open changes no row.

import type { Db } from "./db.ts";

export const SEEDED_STATUSES = [
  { id: "new", name: "New", color: "#2563EB" },
  { id: "warming", name: "Warming", color: "#CA8A04" },
  { id: "active", name: "Active", color: "#16A34A" },
  { id: "flagged", name: "Flagged", color: "#DC2626" },
  { id: "retired", name: "Retired", color: "#6C7874" },
] as const;

export function migrateOrganisation(db: Db): void {
  db.transaction(() => {
    db.exec(
      "CREATE INDEX IF NOT EXISTS idx_profiles_deleted ON profiles(deleted_at);" +
        "CREATE INDEX IF NOT EXISTS idx_profiles_status_id ON profiles(status_id);" +
        // One default group at most (default-group spec D1). Every indexed value
        // is 1, so the unique index holds one row.
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_single_default ON groups(is_default) WHERE is_default = 1;",
    );
    seedStatuses(db);
    db.prepare("UPDATE profiles SET status_id = status WHERE status_id IS NULL").run();
  })();
}

function seedStatuses(db: Db): void {
  const hasStatus = db.prepare("SELECT 1 FROM profile_statuses LIMIT 1").get();
  const hasStatusId = db.prepare("SELECT 1 FROM profiles WHERE status_id IS NOT NULL LIMIT 1").get();
  if (hasStatus || hasStatusId) return;
  const insert = db.prepare(
    "INSERT INTO profile_statuses (id, name, color, position, created_at) VALUES (?, ?, ?, ?, ?)",
  );
  const createdAt = new Date().toISOString();
  SEEDED_STATUSES.forEach((status, position) => insert.run(status.id, status.name, status.color, position, createdAt));
}
