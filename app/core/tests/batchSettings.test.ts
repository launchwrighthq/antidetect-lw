// The bulkLaunchConcurrency setting of bulk-actions spec 2.5 (D4): default 2,
// a whole number from 1 to 6, and a 422 invalid_setting for any other value.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppSettings } from "../src/index.ts";
import { requestJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

describe("bulkLaunchConcurrency setting", () => {
  let dir: string;
  let harness: CoreHarness;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-batch-settings-"));
    harness = await startCoreHarness(dir);
  });

  afterEach(async () => {
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("defaults to 2", async () => {
    const settings = await requestJson<AppSettings>(harness.base, "GET", "/api/settings");
    expect(settings.body.bulkLaunchConcurrency).toBe(2);
  });

  it.each([7, 0, 2.5, "3"])("refuses %j with 422 invalid_setting and keeps the stored value", async (value) => {
    const reply = await requestJson(harness.base, "PATCH", "/api/settings", { bulkLaunchConcurrency: value, autostart: true });
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: "invalid_setting", setting: "bulkLaunchConcurrency" });
    const settings = await requestJson<AppSettings>(harness.base, "GET", "/api/settings");
    expect(settings.body).toMatchObject({ bulkLaunchConcurrency: 2, autostart: false });
  });

  it("stores a value from 1 to 6", async () => {
    const reply = await requestJson<AppSettings>(harness.base, "PATCH", "/api/settings", { bulkLaunchConcurrency: 6 });
    expect(reply.status).toBe(200);
    expect(reply.body.bulkLaunchConcurrency).toBe(6);
    expect((await requestJson<AppSettings>(harness.base, "GET", "/api/settings")).body.bulkLaunchConcurrency).toBe(6);
  });
});
