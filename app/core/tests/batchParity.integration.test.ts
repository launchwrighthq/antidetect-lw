// One behavior for one profile and for many (bulk-actions spec 2.4, D3, D15,
// D21). Each action runs once through its single route and once as a batch of
// one, and the test compares the profile state and the error code. A batch
// launch and a tile launch hand the engine host the same launch options.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EngineLaunchOptions } from "@antidetect/engine-host";
import type { BatchDto, ProfileDetail, ProfileSummary, SelfTestRun } from "../src/index.ts";
import { heldEngineHost, requestJson, startCoreHarness, type CoreHarness, type HeldEngineHost, type JsonReply } from "./support/coreHarness.ts";

const MISSING = "no-such-profile";
const STATUS_CODES: Record<number, string> = { 400: "bad_request", 404: "not_found", 409: "conflict", 422: "unprocessable" };

type Action = "launch" | "stop" | "delete" | "clone" | "selfTest" | "move";

describe("batch parity with the single routes", () => {
  let dir: string;
  let engine: HeldEngineHost;
  let harness: CoreHarness;
  let groupId: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-batch-parity-"));
    engine = heldEngineHost(false);
    harness = await startCoreHarness(dir, undefined, { wrapEngineHost: () => engine.host });
    groupId = (await requestJson<{ id: string }>(harness.base, "POST", "/api/groups", { name: "Shop" })).body.id;
  });

  afterEach(async () => {
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function createProfile(name: string): Promise<ProfileSummary> {
    return (await requestJson<ProfileSummary>(harness.base, "POST", "/api/profiles", { name, deviceProfileId: "dev-desktop" })).body;
  }

  function single(action: Action, id: string): Promise<JsonReply> {
    const path = `/api/profiles/${id}`;
    if (action === "launch") return requestJson(harness.base, "POST", `${path}/launch`, {});
    if (action === "stop") return requestJson(harness.base, "POST", `${path}/stop`);
    if (action === "delete") return requestJson(harness.base, "DELETE", path);
    if (action === "clone") return requestJson(harness.base, "POST", `${path}/clone`);
    if (action === "selfTest") return requestJson(harness.base, "POST", `${path}/self-test`);
    return requestJson(harness.base, "PATCH", path, { groupId });
  }

  async function batchOfOne(action: Action, id: string): Promise<BatchDto> {
    const params = action === "move" ? { groupId } : {};
    const started = await requestJson<BatchDto>(harness.base, "POST", "/api/batches", { action, profileIds: [id], params });
    expect(started.status).toBe(201);
    await harness.batches.runner.settled(started.body.id);
    return (await requestJson<BatchDto>(harness.base, "GET", `/api/batches/${started.body.id}`)).body;
  }

  function singleCode(reply: JsonReply): string | null {
    if (reply.status < 400) return null;
    return typeof reply.body.code === "string" ? reply.body.code : (STATUS_CODES[reply.status] ?? "internal");
  }

  // The profile state an action changes, with the ids and times left out.
  async function stateOf(action: Action, id: string, resultId: string | null): Promise<unknown> {
    const detail = await requestJson<ProfileDetail>(harness.base, "GET", `/api/profiles/${id}`);
    // A delete moves the profile to the trash (organisation spec 2.7), so the row still answers.
    if (action === "delete") return detail.status === 200 && detail.body.deletedAt !== null ? "trashed" : detail.status;
    if (action === "clone") {
      const clone = (await requestJson<ProfileDetail>(harness.base, "GET", `/api/profiles/${resultId}`)).body;
      return { name: clone.name.replace(/^(Single|Batch)/, ""), device: clone.device, groupId: clone.groupId };
    }
    if (action === "selfTest") {
      const run = (await requestJson<SelfTestRun>(harness.base, "GET", `/api/profiles/${id}/self-test`)).body;
      return { combinedScore: run.combinedScore, sites: run.sites.map((site) => [site.site, site.verdict]) };
    }
    const summary = (await requestJson<ProfileSummary[]>(harness.base, "GET", "/api/profiles")).body.find((p) => p.id === id);
    return { tileStatus: summary?.tileStatus, display: summary?.display, groupId: summary?.groupId };
  }

  async function prepare(action: Action, id: string): Promise<void> {
    if (action === "stop") await requestJson(harness.base, "POST", `/api/profiles/${id}/launch`, {});
  }

  it.each<Action>(["launch", "stop", "delete", "clone", "selfTest", "move"])(
    "D3: %s gives the same profile state and the same error code singly and as a batch of one",
    async (action) => {
      const one = await createProfile("Single");
      const many = await createProfile("Batch");
      await prepare(action, one.id);
      await prepare(action, many.id);

      const reply = await single(action, one.id);
      expect(reply.status).toBeLessThan(300);
      const batch = await batchOfOne(action, many.id);
      expect(batch.items[0]).toMatchObject({ state: "done", code: null });
      const singleResult = action === "clone" ? String(reply.body.id) : null;
      const batchResult = batch.items[0]?.resultProfileId ?? null;
      if (action === "clone") expect(batchResult).not.toBeNull();
      const batchState = await stateOf(action, many.id, batchResult);
      expect(batchState).toEqual(await stateOf(action, one.id, singleResult));
      const expected: Record<Action, unknown> = {
        launch: { tileStatus: "running", display: "visible" },
        stop: { tileStatus: "idle", display: null },
        delete: "trashed",
        clone: { name: " copy" },
        selfTest: { combinedScore: expect.any(Number) },
        move: { groupId },
      };
      if (action === "delete") expect(batchState).toBe("trashed");
      else expect(batchState).toMatchObject(expected[action] as object);

      const failed = await single(action, MISSING);
      const failedBatch = await batchOfOne(action, MISSING);
      expect(failedBatch.items[0]?.state).toBe(singleCode(failed) === null ? "done" : "failed");
      expect(failedBatch.items[0]?.code).toBe(singleCode(failed));
    },
  );

  it("D3: a launch of a running profile answers already_running singly and skips it as a batch of one", async () => {
    const profile = await createProfile("Running");
    await requestJson(harness.base, "POST", `/api/profiles/${profile.id}/launch`, {});
    const reply = await single("launch", profile.id);
    expect(reply.status).toBe(409);
    const batch = await batchOfOne("launch", profile.id);
    expect(batch.items[0]).toMatchObject({ state: "skipped", code: singleCode(reply) });
  });

  it("D21: a batch launch and a tile launch hand the engine host the same launch options", async () => {
    const profile = await createProfile("Same");
    const strip = (options: EngineLaunchOptions | undefined): Record<string, unknown> => {
      if (!options) throw new Error("no launch reached the engine host");
      const { socketPath: _socketPath, ...rest } = options;
      return rest;
    };
    for (const display of ["visible", "hidden"] as const) {
      engine.launches.length = 0;
      await requestJson(harness.base, "POST", `/api/profiles/${profile.id}/launch`, { display });
      await requestJson(harness.base, "POST", `/api/profiles/${profile.id}/stop`);
      const started = await requestJson<BatchDto>(harness.base, "POST", "/api/batches", {
        action: "launch",
        profileIds: [profile.id],
        params: { display },
      });
      await harness.batches.runner.settled(started.body.id);
      await requestJson(harness.base, "POST", `/api/profiles/${profile.id}/stop`);
      expect(engine.launches).toHaveLength(2);
      expect(strip(engine.launches[1])).toEqual(strip(engine.launches[0]));
    }
  });
});
