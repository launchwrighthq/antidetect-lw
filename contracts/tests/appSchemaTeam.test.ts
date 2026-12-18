import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

// The loader of app/profiles/src/db.ts runs db.exec(schema) on every open
// (its column top-up is tested in app/profiles/tests/db.test.ts). This test
// runs the same exec with node:sqlite, because contracts has no better-sqlite3.
const schema = readFileSync(new URL("../db/app-schema.sql", import.meta.url), "utf8");
const teamMarker = "-- Team sharing";
const preTeamSchema = schema.slice(0, schema.indexOf(teamMarker));

const TEAM_COLUMNS: Record<string, string[]> = {
  team_profiles: [
    "profile_id",
    "team_group_id",
    "local_rev",
    "record_version",
    "key_version",
    "highest_head_rev",
    "highest_record_version",
    "sync_state",
    "conflict_json",
    "fence",
    "lock_kind",
    "checkout_until",
    "upload_pending_since",
  ],
  team_sessions: ["profile_id", "pid", "socket_path", "core_pid", "started_at"],
  team_cache: ["key", "json", "updated_at"],
  activity_outbox: ["id", "at", "event_json", "sent_at"],
};

function columns(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name);
}

function insertProfile(db: DatabaseSync, id: string): void {
  db.prepare(
    "INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at) " +
      "VALUES (?, 'p', 'd', '/tmp/p', 'a', 'b', 'c', 'e', '2026-11-23T00:00:00Z')",
  ).run(id);
}

describe("app schema team tables", () => {
  it("holds the team section after every older table", () => {
    expect(schema.indexOf(teamMarker)).toBeGreaterThan(0);
    expect(preTeamSchema).not.toMatch(/team_profiles|activity_outbox/);
    expect(schema).not.toMatch(/\bDROP\b/i);
  });

  it("adds the four team tables to a database from before the team release and keeps its profiles", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(preTeamSchema);
    insertProfile(db, "p1");
    for (const table of Object.keys(TEAM_COLUMNS)) expect(columns(db, table)).toEqual([]);

    db.exec(schema);
    db.exec(schema);

    for (const [table, expected] of Object.entries(TEAM_COLUMNS)) expect(columns(db, table)).toEqual(expected);
    expect(db.prepare("SELECT id FROM profiles").all()).toEqual([{ id: "p1" }]);
    db.close();
  });

  it("drops the team binding with its profile", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(schema);
    insertProfile(db, "p1");
    db.prepare(
      "INSERT INTO team_profiles (profile_id, team_group_id, local_rev, record_version, key_version, " +
        "highest_head_rev, highest_record_version, sync_state) VALUES ('p1', 'g1', 1, 1, 1, 1, 1, 'synced')",
    ).run();
    db.prepare("DELETE FROM profiles WHERE id = 'p1'").run();
    expect(db.prepare("SELECT COUNT(*) AS n FROM team_profiles").get()).toEqual({ n: 0 });
    db.close();
  });

  it("refuses a team binding with no group or no sync state", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(schema);
    insertProfile(db, "p1");
    expect(() =>
      db
        .prepare(
          "INSERT INTO team_profiles (profile_id, local_rev, record_version, key_version, highest_head_rev, " +
            "highest_record_version, sync_state) VALUES ('p1', 1, 1, 1, 1, 1, 'synced')",
        )
        .run(),
    ).toThrow(/NOT NULL/);
    db.close();
  });
});
