// The restart rule of bulk-actions spec 2.3 (D2): a core stopped during a batch,
// then started on the same data folder, reads the open items and the batch as
// interrupted and starts no engine.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInMemoryKeychain } from "@antidetect/proxy";
import type { BatchDto, BatchSummaryDto, ProfileSummary } from "../src/index.ts";
import { heldEngineHost, requestJson, startCoreHarness, waitFor, type CoreHarness } from "./support/coreHarness.ts";

describe("batch restart", () => {
  let dir: string;
  let harness: CoreHarness | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-batch-restart-"));
  });

  afterEach(async () => {
    await harness?.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("D2: open items and the batch read interrupted after a restart, and no new engine starts", async () => {
    const keychain = createInMemoryKeychain();
    const first = heldEngineHost();
    const before = await startCoreHarness(dir, undefined, { keychain, wrapEngineHost: () => first.host });
    const ids: string[] = [];
    for (const name of ["A", "B", "C", "D"]) {
      ids.push((await requestJson<ProfileSummary>(before.base, "POST", "/api/profiles", { name, deviceProfileId: "dev-desktop" })).body.id);
    }
    const started = (await requestJson<BatchDto>(before.base, "POST", "/api/batches", { action: "launch", profileIds: ids })).body;
    await waitFor(() => first.waiting() === 2, "2 held launches");
    // The stop waits for the held launches, which end during it and stop their own
    // engines; the stopped runner writes nothing.
    const stopping = before.service.stop();
    first.releaseAll();
    await stopping;

    const second = heldEngineHost(false);
    harness = await startCoreHarness(dir, undefined, { keychain, wrapEngineHost: () => second.host });
    const batch = (await requestJson<BatchDto>(harness.base, "GET", `/api/batches/${started.id}`)).body;
    expect(batch.state).toBe("interrupted");
    expect(batch.finishedAt).not.toBeNull();
    expect(batch.counts).toMatchObject({ interrupted: 4, queued: 0, running: 0 });
    expect((await requestJson<BatchSummaryDto[]>(harness.base, "GET", "/api/batches?state=active")).body).toHaveLength(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(second.launches).toHaveLength(0);
    expect(harness.sessions.listActive()).toHaveLength(0);
  });
});
