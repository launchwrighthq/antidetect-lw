import { describe, expect, it } from "vitest";
import {
  BATCH_ACTIONS,
  BATCH_ITEM_STATES,
  BATCH_MAX_ITEMS,
  BATCH_RETENTION,
  BATCH_STATES,
  BULK_LAUNCH_CONCURRENCY,
  BULK_STOP_CONCURRENCY,
  CSV_COLUMNS,
  CSV_MAX_BYTES,
  LOW_MEMORY_BYTES,
  NOTES_MAX_CHARS,
  PROFILE_NAME_MAX_CHARS,
  PROXY_ASSIGN_MODES,
  RETRYABLE_ACTIONS,
} from "../src/index.ts";

describe("batch constants match the bulk-actions spec", () => {
  it("lists the actions and the states of 2.2", () => {
    expect(BATCH_ACTIONS).toEqual([
      "createFromCsv", "createMany", "launch", "stop", "delete",
      "clone", "selfTest", "assignProxy", "move", "tags", "restore",
    ]);
    expect(BATCH_STATES).toEqual(["running", "cancelling", "finished", "cancelled", "interrupted"]);
    expect(BATCH_ITEM_STATES).toEqual([
      "queued", "running", "done", "failed", "skipped", "cancelled", "interrupted",
    ]);
    expect(PROXY_ASSIGN_MODES).toEqual(["each", "roundRobin", "shared", "provider", "none"]);
  });

  it("holds the limits of 2.5", () => {
    expect(BATCH_MAX_ITEMS).toBe(1000);
    expect(CSV_MAX_BYTES).toBe(2_097_152);
    expect(NOTES_MAX_CHARS).toBe(4000);
    expect(PROFILE_NAME_MAX_CHARS).toBe(120);
    expect(BULK_LAUNCH_CONCURRENCY).toEqual({ default: 2, min: 1, max: 6 });
    expect(BULK_STOP_CONCURRENCY).toBe(8);
    expect(LOW_MEMORY_BYTES).toBe(1_610_612_736);
    expect(BATCH_RETENTION).toBe(20);
  });

  it("lists the CSV columns of 2.9 and the retry actions of 2.6", () => {
    expect(CSV_COLUMNS).toEqual([
      "name", "group", "device", "proxy", "locale", "start_pages", "tags", "notes", "cookies_file",
    ]);
    expect(RETRYABLE_ACTIONS).toEqual(["launch", "stop", "delete", "clone", "selfTest", "move", "tags", "restore"]);
    expect(RETRYABLE_ACTIONS).not.toContain("createFromCsv");
    expect(RETRYABLE_ACTIONS).not.toContain("assignProxy");
  });
});
