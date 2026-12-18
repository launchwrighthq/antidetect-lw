// M1 (spec 3.5 "Site lists rot"): the count of sessions in a row that met a
// login wall on a list site, over a real SQLite app database. Two stores on
// one file stand for two cores.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Db } from "@antidetect/profiles";
import { WarmupLoginWallStore } from "../../src/warmup/loginWallStore.ts";

const AT = "2026-11-23T09:00:00.000Z";

describe("WarmupLoginWallStore", () => {
  let dir: string;
  let db: Db;
  let store: WarmupLoginWallStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "warmup-login-walls-"));
    db = openDatabase(join(dir, "app.db"));
    store = new WarmupLoginWallStore(db);
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("counts one per session with a wall on the host", () => {
    for (let session = 0; session < 3; session += 1) store.recordSession({ walled: ["www.wall.example"], clear: ["www.open.example"] }, AT);
    expect(store.streaks(1)).toEqual(new Map([["www.wall.example", 3]]));
  });

  it("resets the count when a later session reaches the host with no wall", () => {
    store.recordSession({ walled: ["www.wall.example"], clear: [] }, AT);
    store.recordSession({ walled: ["www.wall.example"], clear: [] }, AT);
    store.recordSession({ walled: [], clear: ["www.wall.example"] }, AT);
    store.recordSession({ walled: ["www.wall.example"], clear: [] }, AT);
    expect(store.streaks(1).get("www.wall.example")).toBe(1);
  });

  it("keeps the count over a session that does not open the host", () => {
    store.recordSession({ walled: ["www.wall.example"], clear: [] }, AT);
    store.recordSession({ walled: [], clear: ["www.other.example"] }, AT);
    store.recordSession({ walled: ["www.wall.example"], clear: [] }, AT);
    expect(store.streaks(2).get("www.wall.example")).toBe(2);
  });

  it("counts a host as walled when the same session also reached it clear", () => {
    store.recordSession({ walled: ["www.wall.example"], clear: ["www.wall.example"] }, AT);
    expect(store.streaks(1).get("www.wall.example")).toBe(1);
  });

  it("returns only the hosts at the threshold or above", () => {
    store.recordSession({ walled: ["www.a.example", "www.b.example"], clear: [] }, AT);
    store.recordSession({ walled: ["www.a.example"], clear: [] }, AT);
    store.recordSession({ walled: ["www.a.example"], clear: [] }, AT);
    expect([...store.streaks(3).keys()]).toEqual(["www.a.example"]);
  });

  it("loses no count when two cores write to one database", () => {
    const second = openDatabase(join(dir, "app.db"));
    try {
      const other = new WarmupLoginWallStore(second);
      store.recordSession({ walled: ["www.wall.example"], clear: [] }, AT);
      other.recordSession({ walled: ["www.wall.example"], clear: [] }, AT);
      store.recordSession({ walled: ["www.wall.example"], clear: [] }, AT);
      expect(other.streaks(3).get("www.wall.example")).toBe(3);
    } finally {
      second.close();
    }
  });
});
