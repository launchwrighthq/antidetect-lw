// Puzzle mode spec R1 and 3.1 step 1: a database from before modes gains
// solver_events.solver_mode at open, keeps every row, and reads them with mode null.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Db } from "@antidetect/profiles";
import { SolverEventsStore } from "../../src/solvers/solverEventsStore.ts";

const OLD_SOLVER_EVENTS = `CREATE TABLE solver_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id  TEXT NOT NULL,
  tab_id      TEXT NOT NULL,
  at          TEXT NOT NULL,
  host        TEXT NOT NULL,
  kind        TEXT NOT NULL,
  solver_id   TEXT,
  attempt     INTEGER NOT NULL,
  outcome     TEXT NOT NULL,
  error_code  TEXT,
  duration_ms INTEGER NOT NULL,
  cost_cents  REAL NOT NULL DEFAULT 0
)`;

const OLD_ROW =
  "INSERT INTO solver_events (profile_id, tab_id, at, host, kind, solver_id, attempt, outcome, error_code, duration_ms, cost_cents) " +
  "VALUES ('p1', 't1', ?, 'example.com', 'turnstile', ?, 1, 'solved', NULL, 900, ?)";

describe("solver_events of an old database", () => {
  let dir: string;
  let db: Db;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "solver-events-old-"));
    const path = join(dir, "app.db");
    const old = new Database(path);
    old.exec(OLD_SOLVER_EVENTS);
    old.prepare(OLD_ROW).run("2026-12-02T10:00:00.000Z", "capsolver", 0.12);
    old.prepare(OLD_ROW).run("2026-12-02T10:00:01.000Z", "builtin", 0);
    old.close();
    db = openDatabase(path);
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("adds solver_mode and keeps every row with mode null", () => {
    const columns = (db.prepare("PRAGMA table_info(solver_events)").all() as { name: string }[]).map((column) => column.name);
    expect(columns.at(-1)).toBe("solver_mode");
    const events = new SolverEventsStore(db).newest();
    expect(events.map((event) => [event.solverId, event.mode, event.costCents])).toEqual([
      ["builtin", null, 0],
      ["capsolver", null, 0.12],
    ]);
  });

  it("records a puzzle row beside the old rows", () => {
    const events = new SolverEventsStore(db);
    events.record({
      profileId: "p1",
      tabId: "t2",
      at: "2026-12-02T11:00:00.000Z",
      host: "example.com",
      kind: "recaptcha-v2",
      solverId: "capsolver",
      mode: "puzzle",
      attempt: 1,
      outcome: "solved",
      errorCode: null,
      durationMs: 4000,
      costCents: 0.2,
    });
    expect(events.newest().map((event) => event.mode)).toEqual(["puzzle", null, null]);
  });
});
