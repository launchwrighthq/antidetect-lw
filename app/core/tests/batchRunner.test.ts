// The batch runner of bulk-actions spec 2.5 and 2.6 (D4 to D7, D19) through the
// running core. A held engine host spawns nothing and holds each launch, so a
// test sees the launches in flight and frees them one by one.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HiddenDisplayUnavailableError } from "@antidetect/engine-host";
import type { BatchDto, ProfileSummary } from "../src/index.ts";
import { heldEngineHost, requestJson, startCoreHarness, waitFor, type CoreHarness, type HeldEngineHost } from "./support/coreHarness.ts";

const GIB = 1024 ** 3;

describe("batch runner", () => {
  let dir: string;
  let engine: HeldEngineHost;
  let freeMemory: number;
  let harness: CoreHarness;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-batch-runner-"));
    engine = heldEngineHost();
    freeMemory = 64 * GIB;
    harness = await startCoreHarness(dir, undefined, {
      wrapEngineHost: () => engine.host,
      availableMemoryBytes: () => Promise.resolve(freeMemory),
    });
  });

  afterEach(async () => {
    engine.releaseAll();
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function createProfiles(count: number): Promise<ProfileSummary[]> {
    const created: ProfileSummary[] = [];
    for (let n = 1; n <= count; n += 1) {
      const reply = await requestJson<ProfileSummary>(harness.base, "POST", "/api/profiles", {
        name: `Batch ${n}`,
        deviceProfileId: "dev-desktop",
      });
      created.push(reply.body);
    }
    return created;
  }

  async function startBatch(body: unknown): Promise<BatchDto> {
    const reply = await requestJson<BatchDto>(harness.base, "POST", "/api/batches", body);
    expect(reply.status).toBe(201);
    return reply.body;
  }

  async function readBatch(id: string): Promise<BatchDto> {
    return (await requestJson<BatchDto>(harness.base, "GET", `/api/batches/${id}`)).body;
  }

  it("D4: a launch batch of 10 at concurrency 2 never has more than 2 items running, and every item ends done", async () => {
    const profiles = await createProfiles(10);
    const batch = await startBatch({ action: "launch", profileIds: profiles.map((p) => p.id), params: { display: "hidden" } });
    let maxRunning = 0;
    for (let freed = 0; freed < 10; freed += 1) {
      await waitFor(() => engine.waiting() === Math.min(2, 10 - freed), `${Math.min(2, 10 - freed)} held launches`);
      const now = await readBatch(batch.id);
      maxRunning = Math.max(maxRunning, now.counts.running);
      expect(now.counts.running).toBeLessThanOrEqual(2);
      engine.releaseOne();
    }
    await harness.batches.runner.settled(batch.id);
    const done = await readBatch(batch.id);
    expect(done.state).toBe("finished");
    expect(done.counts.done).toBe(10);
    expect(maxRunning).toBe(2);
    expect(engine.maxInFlight()).toBe(2);
    expect(engine.launches.every((launch) => launch.display !== undefined)).toBe(true);
  });

  it("D5: below 1.5 GiB the first launch item fails low_memory, the rest are skipped with it, and no engine starts", async () => {
    freeMemory = 1.0 * GIB;
    const profiles = await createProfiles(4);
    const batch = await startBatch({ action: "launch", profileIds: profiles.map((p) => p.id) });
    await harness.batches.runner.settled(batch.id);
    const done = await readBatch(batch.id);
    expect(done.state).toBe("finished");
    expect(done.items[0]).toMatchObject({ state: "failed", code: "low_memory", message: "Launch stopped: 1.0 GB free, 1.5 GB needed." });
    expect(done.items.slice(1).every((item) => item.state === "skipped" && item.code === "low_memory")).toBe(true);
    expect(engine.launches).toHaveLength(0);
    expect(engine.maxInFlight()).toBe(0);
  });

  it("D6: a hidden batch on a host with no compositor fails item 1 display_unavailable and skips the rest with it", async () => {
    await requestJson(harness.base, "PATCH", "/api/settings", { bulkLaunchConcurrency: 1 });
    engine.refusal = new HiddenDisplayUnavailableError("a hidden launch needs kwin_wayland on PATH");
    const profiles = await createProfiles(5);
    const batch = await startBatch({ action: "launch", profileIds: profiles.map((p) => p.id), params: { display: "hidden" } });
    await harness.batches.runner.settled(batch.id);
    const done = await readBatch(batch.id);
    expect(done.items[0]).toMatchObject({ state: "failed", code: "display_unavailable" });
    expect(done.items[0]?.message).toContain("kwin_wayland");
    expect(done.items.slice(1).every((item) => item.state === "skipped" && item.code === "display_unavailable")).toBe(true);
    expect(done.counts).toMatchObject({ failed: 1, skipped: 4, done: 0 });
  });

  it("D7: cancel during a launch batch of 10 lets the 2 in flight finish done and cancels the 8 queued", async () => {
    const profiles = await createProfiles(10);
    const batch = await startBatch({ action: "launch", profileIds: profiles.map((p) => p.id) });
    await waitFor(() => engine.waiting() === 2, "2 held launches");
    const cancelling = (await requestJson<BatchDto>(harness.base, "POST", `/api/batches/${batch.id}/cancel`)).body;
    expect(cancelling.state).toBe("cancelling");
    expect(cancelling.counts).toMatchObject({ running: 2, cancelled: 8, queued: 0 });
    engine.releaseAll();
    await harness.batches.runner.settled(batch.id);
    const done = await readBatch(batch.id);
    expect(done.state).toBe("cancelled");
    expect(done.counts).toMatchObject({ done: 2, cancelled: 8 });
    expect(engine.launches).toHaveLength(2);
    const again = await requestJson<BatchDto>(harness.base, "POST", `/api/batches/${batch.id}/cancel`);
    expect(again.status).toBe(200);
    expect(again.body.state).toBe("cancelled");
  });

  it("D19: a profile held by a running batch is skipped in_other_batch, and a tile launch starts while the batch holds both slots", async () => {
    const [a, b, c, tile] = await createProfiles(4);
    if (!a || !b || !c || !tile) throw new Error("four profiles were not created");
    engine.holdIf = (options) => !options.userDataDir.includes(tile.id);
    const first = await startBatch({ action: "launch", profileIds: [a.id, b.id, c.id] });
    await waitFor(() => engine.waiting() === 2, "2 held launches");

    const second = await startBatch({ action: "selfTest", profileIds: [a.id, c.id] });
    expect(second.items.map((item) => [item.state, item.code])).toEqual([
      ["skipped", "in_other_batch"],
      ["skipped", "in_other_batch"],
    ]);

    const launched = await requestJson(harness.base, "POST", `/api/profiles/${tile.id}/launch`, {});
    expect(launched.status).toBe(200);
    expect(engine.waiting()).toBe(2);
    expect((await readBatch(first.id)).counts).toMatchObject({ running: 2, queued: 1 });

    engine.releaseAll();
    await harness.batches.runner.settled(first.id);
    expect((await readBatch(first.id)).counts.done).toBe(3);
  });

  it("a running profile in a launch batch is skipped already_running", async () => {
    engine.releaseAll();
    const [running, idle] = await createProfiles(2);
    if (!running || !idle) throw new Error("two profiles were not created");
    await requestJson(harness.base, "POST", `/api/profiles/${running.id}/launch`, {});
    const batch = await startBatch({ action: "launch", profileIds: [running.id, idle.id] });
    await harness.batches.runner.settled(batch.id);
    const done = await readBatch(batch.id);
    expect(done.items.map((item) => [item.state, item.code])).toEqual([
      ["skipped", "already_running"],
      ["done", null],
    ]);
  });
});
