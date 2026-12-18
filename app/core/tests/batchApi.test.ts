// The batch routes of bulk-actions spec 2.2 and 2.3 (D1, D16, D20, R1): the
// refusals before any write, a client that leaves and reads the batch later, the
// retention of 20 ended batches, and no secret in the batch tables.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import type { BatchDto, BatchSummaryDto, ProfileSummary } from "../src/index.ts";
import { heldEngineHost, requestJson, startCoreHarness, waitFor, type CoreHarness, type HeldEngineHost } from "./support/coreHarness.ts";

describe("batch API", () => {
  let dir: string;
  let engine: HeldEngineHost;
  let harness: CoreHarness;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-batch-api-"));
    engine = heldEngineHost(false);
    harness = await startCoreHarness(dir, undefined, { wrapEngineHost: () => engine.host });
  });

  afterEach(async () => {
    engine.releaseAll();
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function createProfile(name: string): Promise<ProfileSummary> {
    return (await requestJson<ProfileSummary>(harness.base, "POST", "/api/profiles", { name, deviceProfileId: "dev-desktop" })).body;
  }

  function batchCount(): number {
    return harness.batches.store.list(false).length;
  }

  it("refuses 1001 profile ids with 413 too_many_items and writes no batch", async () => {
    const ids = Array.from({ length: 1001 }, (_, n) => `p${n}`);
    const reply = await requestJson(harness.base, "POST", "/api/batches", { action: "stop", profileIds: ids });
    expect(reply.status).toBe(413);
    expect(reply.body).toMatchObject({ code: "too_many_items" });
    expect(batchCount()).toBe(0);
  });

  it("D4: a 3 MiB CSV reaches the CSV check and answers 413 csv_too_large on both CSV routes", async () => {
    const csv = `name\n${"x".repeat(3 * 1024 * 1024)}\n`;
    const batch = await requestJson(harness.base, "POST", "/api/batches", { action: "createFromCsv", params: { csv } });
    expect(batch.status).toBe(413);
    expect(batch.body).toMatchObject({ code: "csv_too_large" });
    const preview = await requestJson(harness.base, "POST", "/api/profiles/csv/preview", { csv });
    expect(preview.status).toBe(413);
    expect(preview.body).toMatchObject({ code: "csv_too_large" });
    expect(batchCount()).toBe(0);
  });

  it("D4: a 5 MiB CSV over the 4 MiB body limit answers 413 csv_too_large on both CSV routes", async () => {
    const csv = `name\n${"x".repeat(5 * 1024 * 1024)}\n`;
    const batch = await requestJson(harness.base, "POST", "/api/batches", { action: "createFromCsv", params: { csv } });
    expect(batch.status).toBe(413);
    expect(batch.body).toMatchObject({ code: "csv_too_large", limit: 2 * 1024 * 1024 });
    const preview = await requestJson(harness.base, "POST", "/api/profiles/csv/preview", { csv });
    expect(preview.status).toBe(413);
    expect(preview.body).toMatchObject({ code: "csv_too_large", limit: 2 * 1024 * 1024 });
    expect(batchCount()).toBe(0);
  });

  it("refuses an empty profile list with 422 no_profiles", async () => {
    const reply = await requestJson(harness.base, "POST", "/api/batches", { action: "launch", profileIds: [] });
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: "no_profiles" });
    expect(batchCount()).toBe(0);
  });

  it("refuses an unknown action and bad params with 422 invalid_params", async () => {
    const profile = await createProfile("One");
    const unknown = await requestJson(harness.base, "POST", "/api/batches", { action: "explode", profileIds: [profile.id] });
    expect(unknown.status).toBe(422);
    expect(unknown.body).toMatchObject({ code: "invalid_params" });
    const badDisplay = await requestJson(harness.base, "POST", "/api/batches", {
      action: "launch",
      profileIds: [profile.id],
      params: { display: "sideways" },
    });
    expect(badDisplay.status).toBe(422);
    expect(badDisplay.body).toMatchObject({ code: "invalid_params" });
    expect(batchCount()).toBe(0);
  });

  it("D16: the tags action answers 422 invalid_params naming profile-organisation", async () => {
    const profile = await createProfile("One");
    const reply = await requestJson(harness.base, "POST", "/api/batches", {
      action: "tags",
      profileIds: [profile.id],
      params: { add: ["shop"], remove: [] },
    });
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: "invalid_params" });
    expect(String(reply.body.message)).toContain("profile-organisation");
  });

  it("answers 404 no_such_batch for an unknown id", async () => {
    const got = await requestJson(harness.base, "GET", "/api/batches/nope");
    expect(got.status).toBe(404);
    expect(got.body).toMatchObject({ code: "no_such_batch" });
    const cancel = await requestJson(harness.base, "POST", "/api/batches/nope/cancel");
    expect(cancel.status).toBe(404);
  });

  it("D1: a client that disconnects after the start reads the batch to its end later", async () => {
    engine.hold = true;
    const profiles = [await createProfile("A"), await createProfile("B"), await createProfile("C")];
    const leaving = new AbortController();
    const response = await fetch(`${harness.base}/api/batches`, {
      method: "POST",
      headers: { "content-type": "application/json", connection: "close" },
      body: JSON.stringify({ action: "launch", profileIds: profiles.map((p) => p.id) }),
      signal: leaving.signal,
    });
    expect(response.status).toBe(201);
    leaving.abort();

    const active = (await requestJson<BatchSummaryDto[]>(harness.base, "GET", "/api/batches?state=active")).body;
    expect(active).toHaveLength(1);
    expect(active[0]).not.toHaveProperty("items");
    const id = active[0]?.id as string;
    engine.releaseAll();
    await waitFor(async () => (await requestJson<BatchDto>(harness.base, "GET", `/api/batches/${id}`)).body.state === "finished", "the batch end");
    const done = (await requestJson<BatchDto>(harness.base, "GET", `/api/batches/${id}`)).body;
    expect(done.counts.done).toBe(3);
    expect(done.items.map((item) => item.label)).toEqual(["A", "B", "C"]);
    expect((await requestJson<BatchSummaryDto[]>(harness.base, "GET", "/api/batches?state=active")).body).toHaveLength(0);
  });

  it("D20: after 25 ended batches GET /api/batches lists the 20 newest", async () => {
    const profile = await createProfile("One");
    const ids: string[] = [];
    for (let n = 0; n < 25; n += 1) {
      const started = await requestJson<BatchDto>(harness.base, "POST", "/api/batches", { action: "stop", profileIds: [profile.id] });
      ids.push(started.body.id);
      await harness.batches.runner.settled(started.body.id);
    }
    const listed = (await requestJson<BatchSummaryDto[]>(harness.base, "GET", "/api/batches")).body;
    expect(listed).toHaveLength(20);
    expect(listed.map((batch) => batch.id)).toEqual(ids.slice(5).reverse());
    expect((await requestJson(harness.base, "GET", `/api/batches/${ids[0]}`)).status).toBe(404);
  });

  it("R1: after a move and a launch batch the batch tables hold no secret", async () => {
    const profiles = [await createProfile("A"), await createProfile("B")];
    const move = await requestJson<BatchDto>(harness.base, "POST", "/api/batches", {
      action: "move",
      profileIds: profiles.map((p) => p.id),
      params: { groupName: "Shop US", password: "fake-secret-pw", lines: ["203.0.113.7:8000:u7:fake-secret-pw"] },
    });
    expect(move.status).toBe(201);
    expect(move.body.params).toEqual({ groupName: "Shop US" });
    await harness.batches.runner.settled(move.body.id);
    const launch = await requestJson<BatchDto>(harness.base, "POST", "/api/batches", {
      action: "launch",
      profileIds: profiles.map((p) => p.id),
      params: { display: "hidden", proxyPassword: "fake-secret-pw" },
    });
    await harness.batches.runner.settled(launch.body.id);

    const moved = (await requestJson<BatchDto>(harness.base, "GET", `/api/batches/${move.body.id}`)).body;
    expect(moved.counts.done).toBe(2);
    const groups = (await requestJson<Array<{ name: string }>>(harness.base, "GET", "/api/groups")).body;
    expect(groups.filter((group) => group.name === "Shop US")).toHaveLength(1);

    const db = new Database(join(dir, "app.db"), { readonly: true });
    try {
      const dump = JSON.stringify([db.prepare("SELECT * FROM batches").all(), db.prepare("SELECT * FROM batch_items").all()]);
      expect(dump).not.toContain("fake-secret-pw");
      expect(dump).not.toContain("u7");
      expect(dump).not.toContain("password");
    } finally {
      db.close();
    }
  });
});
