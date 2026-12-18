// The "Speed" check of organisation spec 3.3 (R2): with 2,000 profiles, a
// filtered GET /api/profiles answers in 200 ms or less. The test prints the
// median of five readings so the dated reading can go into the spec.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { startApiHarness, type ApiHarness } from "./support/coreHarness.ts";
import type { ProfileSummary } from "../src/index.ts";

const PROFILES = 2_000;
const LIMIT_MS = 200;

let dir: string;
let harness: ApiHarness;
let promoTag: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-speed-"));
  harness = await startApiHarness(dir);
  promoTag = (await harness.api.createTag({ name: "promo" })).id;
  const tagged: string[] = [];
  for (let index = 0; index < PROFILES; index += 1) {
    const profile = await harness.profiles.create({
      name: index % 4 === 0 ? `shop-${index}` : `profile-${index}`,
      deviceProfileId: index % 3 === 0 ? "dev-mobile" : "dev-desktop",
      notes: `seeded profile ${index}\nline two`,
    });
    if (index % 2 === 0) tagged.push(profile.id);
  }
  await harness.profiles.assignTag(promoTag, tagged, "add");
}, 300_000);

afterAll(async () => {
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

describe("profile search speed", () => {
  it("answers a filtered GET /api/profiles over 2,000 profiles in 200 ms or less", async () => {
    const url = `/api/profiles?search=shop&tag=${promoTag}`;
    const warm = await harness.app.inject({ method: "GET", url });
    expect((warm.json() as ProfileSummary[]).length).toBe(PROFILES / 4);

    const readings: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const started = performance.now();
      const reply = await harness.app.inject({ method: "GET", url });
      readings.push(performance.now() - started);
      expect(reply.statusCode).toBe(200);
    }
    const median = [...readings].sort((a, b) => a - b)[2]!;
    process.stdout.write(
      `R2 speed reading ${new Date().toISOString()}: ${median.toFixed(1)} ms median over 5 runs ` +
        `(${readings.map((ms) => ms.toFixed(1)).join(", ")}) for ${PROFILES} profiles\n`,
    );
    expect(median).toBeLessThanOrEqual(LIMIT_MS);
  }, 60_000);
});
