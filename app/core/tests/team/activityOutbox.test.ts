// The activity_outbox table over a real app.db (team-sharing spec 2.11, D14):
// an insert inside a rolled-back transaction leaves no row, pending pages in
// time order per user, and markSent hides a row from pending.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, type Db } from "@antidetect/profiles";
import { ActivityOutbox, type OutboxEvent } from "../../src/team/activityOutbox.ts";

function event(id: string, at: string, actorUserId: string | null = "user-1"): OutboxEvent {
  return {
    id,
    at,
    actorUserId,
    machineId: "machine-1",
    actorTokenId: null,
    via: "ui",
    action: "profile.launched",
    profileId: "p1",
    groupId: "g1",
    nameCt: null,
    profileName: "Shop 1",
    detail: { display: "visible" },
  };
}

describe("activity outbox", () => {
  let dir: string;
  let db: Db;
  let outbox: ActivityOutbox;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "activity-outbox-"));
    db = openDatabase(join(dir, "app.db"));
    outbox = new ActivityOutbox(db);
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps no event of a transaction that rolls back", () => {
    const failing = db.transaction(() => {
      outbox.insert(event("e1", "2026-11-23T10:00:00.000Z"));
      throw new Error("the local change failed");
    });
    expect(failing).toThrow("the local change failed");
    expect(outbox.pending(10)).toEqual([]);
  });

  it("pages unsent events in time order and skips sent ones", () => {
    outbox.insert(event("e3", "2026-11-23T10:00:03.000Z"));
    outbox.insert(event("e1", "2026-11-23T10:00:01.000Z"));
    outbox.insert(event("e2", "2026-11-23T10:00:02.000Z"));
    outbox.insert(event("e1", "2026-11-23T10:00:09.000Z"));
    expect(outbox.pending(2).map((row) => row.id)).toEqual(["e1", "e2"]);
    expect(outbox.pending(10, { after: { at: "2026-11-23T10:00:02.000Z", id: "e2" } }).map((row) => row.id)).toEqual(["e3"]);
    outbox.markSent(["e1", "e3"], "2026-11-23T10:01:00.000Z");
    expect(outbox.pending(10).map((row) => row.id)).toEqual(["e2"]);
    expect(outbox.pending(10)[0]).toEqual(event("e2", "2026-11-23T10:00:02.000Z"));
  });

  it("filters pending events by the acting user and keeps events with no user", () => {
    outbox.insert(event("e1", "2026-11-23T10:00:01.000Z", "user-1"));
    outbox.insert(event("e2", "2026-11-23T10:00:02.000Z", "user-2"));
    outbox.insert(event("e3", "2026-11-23T10:00:03.000Z", null));
    expect(outbox.pending(10, { actorUserId: "user-2" }).map((row) => row.id)).toEqual(["e2", "e3"]);
  });
});
