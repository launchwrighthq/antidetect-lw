// The createFromCsv planner of bulk-actions spec 2.9 (D8, R1) over real stores
// and the batch runner. The CSV text and the proxy credentials reach no batch
// row and no log line.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBatchJobs } from "../src/batchRunner.ts";
import { planCreateFromCsv, previewCsv } from "../src/csvBatch.ts";
import { runItems, startCreateHarness, type CreateHarness } from "./support/createHarness.ts";

describe("Invalid rows", () => {
  let core: CreateHarness;

  beforeEach(async () => {
    core = await startCreateHarness();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await core.dispose();
  });

  const csv = "name,group,locale\nShop-1,Shop US,en-US\nShop-2,xx,xx-XX\nShop-3,shop us,\n";

  it("refuses a file with one invalid row with 422 invalid_rows and the row errors, before any write", async () => {
    await expect(planCreateFromCsv(core.deps(), { csv })).rejects.toMatchObject({
      statusCode: 422,
      code: "invalid_rows",
      fields: { rows: [{ row: 3, name: "Shop-2", errors: [{ column: "locale", code: "unknown_locale" }] }] },
    });
    expect(await core.api.listProfiles()).toEqual([]);
    expect(await core.api.listGroups()).toEqual([]);
  });

  it("creates the valid rows and skips the invalid row as invalid_row with skipInvalid", async () => {
    const plan = await planCreateFromCsv(core.deps(), { csv, skipInvalid: true });
    expect(plan.items.map((item) => [item.row, item.label, item.skip?.code ?? null])).toEqual([
      [2, "Shop-1", null],
      [3, "Shop-2", "invalid_row"],
      [4, "Shop-3", null],
    ]);
    expect(plan.storedParams).toEqual({ skipInvalid: true, rows: 3, columns: ["name", "group", "locale"] });

    const outcomes = await runItems(plan);
    const profiles = await core.api.listProfiles();
    expect(profiles.map((profile) => [profile.name, profile.groupName]).sort()).toEqual([
      ["Shop-1", "Shop US"],
      ["Shop-3", "Shop US"],
    ]);
    expect((await core.api.listGroups()).map((group) => group.name)).toEqual(["Shop US"]);
    expect(profiles.find((profile) => profile.name === "Shop-1")!.locale).toBe("en-US");
    expect(outcomes[1]).toBe("skipped");
  });

  it("matches an existing group without regard to case", async () => {
    const existing = await core.api.createGroup("Shop US");
    await runItems(await planCreateFromCsv(core.deps(), { csv: "name,group\nA,SHOP us\n" }));
    expect((await core.api.listProfiles())[0]!.groupId).toBe(existing.id);
    expect(await core.api.listGroups()).toHaveLength(1);
  });

  it("refuses a 3 MiB file with 413 csv_too_large in the preview and the batch", async () => {
    const big = `name,notes\nA,${"x".repeat(3 * 1024 * 1024)}\n`;
    await expect(planCreateFromCsv(core.deps(), { csv: big })).rejects.toMatchObject({ statusCode: 413, code: "csv_too_large" });
    await expect(previewCsv(core.deps(), { csv: big })).rejects.toMatchObject({ statusCode: 413, code: "csv_too_large" });
  });

  it("keeps no username, no password and no CSV text in batches, batch_items or stderr (R1)", async () => {
    const stderr: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
      stderr.push(String(chunk));
      return true;
    });
    const jobs = createBatchJobs({ db: core.db, ctx: core.ctx, availableMemoryBytes: async () => 8 * 1024 ** 3 });
    const secretCsv = [
      "name,proxy",
      "R1-a,socks5://r1user:r1pass@203.0.113.7:1080",
      "R1-b,203.0.113.8:8000:r1user2:r1pass2",
      "R1-c,r1user3:r1pass3@bad host",
    ].join("\n");

    const plan = await planCreateFromCsv(jobs.deps, { csv: secretCsv, skipInvalid: true });
    const batch = jobs.runner.start("createFromCsv", plan);
    await jobs.runner.settled(batch.id);

    const rows = JSON.stringify([
      core.db.prepare("SELECT * FROM batches").all(),
      core.db.prepare("SELECT * FROM batch_items").all(),
      jobs.runner.read(batch.id),
    ]);
    expect(rows).toContain("SOCKS5 203.0.113.7:1080");
    expect(rows).toContain("HTTP 203.0.113.8:8000");
    for (const text of [rows, stderr.join("")]) {
      expect(text).not.toMatch(/r1user|r1pass|name,proxy/);
    }
    expect(jobs.runner.read(batch.id).items.map((item) => item.state)).toEqual(["done", "done", "skipped"]);
  });
});
