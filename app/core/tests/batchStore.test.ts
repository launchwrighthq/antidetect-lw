// The batch tables of bulk-actions spec 2.3 (D2, D20, R1) on a real app database.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, type Db } from "@antidetect/profiles";
import { BatchStore, memAvailableBytes, scrubParams, type NewBatchItem } from "../src/index.ts";

function item(profileId: string, state: "queued" | "skipped" = "queued"): NewBatchItem {
  return { profileId, row: null, label: profileId, proxyLabel: null, state, code: state === "skipped" ? "already_running" : null, message: null };
}

describe("BatchStore", () => {
  let dir: string;
  let db: Db;
  let store: BatchStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-batch-store-"));
    db = openDatabase(join(dir, "app.db"));
    store = new BatchStore(db);
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("R1: scrubs CSV text, proxy lines and password and username keys at any depth", () => {
    expect(
      scrubParams({
        csv: "name,proxy\nA,h:1:u:p",
        lines: ["h:1:u:p"],
        line: "h:1:u:p",
        password: "x",
        mode: "each",
        proxy: { type: "HTTP", proxyPassword: "x", username: "u" },
      }),
    ).toEqual({ mode: "each", proxy: { type: "HTTP" } });
  });

  it("writes scrubbed params and counts items per state", () => {
    store.create("b1", "launch", { display: "hidden", password: "x" }, [item("p1"), item("p2", "skipped")], "2026-11-23T00:00:00.000Z");
    const batch = store.get("b1");
    expect(batch).toMatchObject({ state: "running", total: 2, params: { display: "hidden" } });
    expect(batch?.counts).toMatchObject({ queued: 1, skipped: 1, done: 0 });
    expect(batch?.items[1]).toMatchObject({ seq: 1, state: "skipped", code: "already_running" });
  });

  it("D2: interruptOpen marks queued and running items of open batches interrupted and leaves ended items", () => {
    store.create("b1", "launch", {}, [item("p1"), item("p2"), item("p3")], "2026-11-23T00:00:00.000Z");
    store.setItem("b1", 0, { state: "done", finishedAt: "2026-11-23T00:00:01.000Z" });
    store.setItem("b1", 1, { state: "running", startedAt: "2026-11-23T00:00:01.000Z" });
    store.create("b2", "stop", {}, [item("p4")], "2026-11-23T00:00:02.000Z");
    store.setItem("b2", 0, { state: "done" });
    store.setState("b2", "finished", "2026-11-23T00:00:03.000Z");

    expect(store.interruptOpen("2026-11-23T00:01:00.000Z")).toBe(1);
    expect(store.get("b1")).toMatchObject({ state: "interrupted", counts: { done: 1, interrupted: 2 } });
    expect(store.get("b2")).toMatchObject({ state: "finished", counts: { done: 1 } });
  });

  it("D19: heldProfiles names the profiles of queued or running items of open batches only", () => {
    store.create("b1", "launch", {}, [item("p1"), item("p2"), item("p3", "skipped")], "2026-11-23T00:00:00.000Z");
    store.setItem("b1", 1, { state: "done" });
    store.create("b2", "launch", {}, [item("p4")], "2026-11-23T00:00:01.000Z");
    store.setState("b2", "cancelled");
    expect([...store.heldProfiles(["p1", "p2", "p3", "p4", "p5"])]).toEqual(["p1"]);
  });

  it("D20: prune keeps the 20 newest ended batches and never an open one", () => {
    store.create("open", "launch", {}, [item("p0")], "2026-11-23T00:00:00.000Z");
    for (let n = 0; n < 25; n += 1) {
      const id = `b${String(n).padStart(2, "0")}`;
      store.create(id, "stop", {}, [item(`p${n}`)], `2026-11-23T00:00:${String(n + 1).padStart(2, "0")}.000Z`);
      store.setState(id, n % 2 === 0 ? "finished" : "cancelled", "2026-11-23T00:01:00.000Z");
    }
    expect(store.prune()).toBe(5);
    const ids = store.list(false).map((batch) => batch.id);
    expect(ids).toHaveLength(21);
    expect(ids[0]).toBe("b24");
    expect(ids).toContain("open");
    expect(ids).not.toContain("b04");
    expect(db.prepare("SELECT COUNT(*) AS n FROM batch_items WHERE batch_id = 'b00'").get()).toEqual({ n: 0 });
    expect(store.list(true).map((batch) => batch.id)).toEqual(["open"]);
  });
});

describe("memAvailableBytes", () => {
  it("reads MemAvailable of /proc/meminfo in bytes", () => {
    expect(memAvailableBytes("MemTotal:       98765432 kB\nMemFree:  1000 kB\nMemAvailable:   10485760 kB\n")).toBe(10 * 1024 ** 3);
    expect(memAvailableBytes("MemTotal: 1 kB\n")).toBeNull();
  });
});
