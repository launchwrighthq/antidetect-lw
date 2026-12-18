// A running profile that moves to another group loads the extensions of that
// group (extensions-marketplace spec 2.7, R13), through PATCH /api/profiles/:id
// on a whole core with the fake engine.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeLoadedExtensions } from "@antidetect/fake-engine";
import type { ProfileSummary, UpdatedProfile } from "../src/dto.ts";
import { postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";
import { buildCrx3, rsaKey } from "./support/crxFixture.ts";
import { createTestLibrary } from "./support/extensionLibraryFixture.ts";
import { buildExtensionZip, mv3Manifest } from "./support/zipFixture.ts";

let dir: string;
let harness: CoreHarness;

async function patchProfile(id: string, patch: Record<string, unknown>): Promise<UpdatedProfile> {
  const response = await fetch(`${harness.base}/api/profiles/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as UpdatedProfile;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-move-load-"));
  harness = await startCoreHarness(dir);
  harness.context.extensions = createTestLibrary({
    db: harness.db,
    dir,
    profiles: harness.profiles,
    deviceDb: harness.context.deviceDb,
    runningSessions: () => harness.sessions.listActive(),
  });
});

afterEach(async () => {
  await harness.service.stop();
  await rm(dir, { recursive: true, force: true });
});

describe("a profile moved to another group (R13)", () => {
  it("loads the extensions of the new group into the running profile", async () => {
    const library = harness.context.extensions!;
    const group = await postJson<{ id: string }>(harness.base, "/api/groups", { name: "Wallets" });
    const bytes = buildCrx3(buildExtensionZip(mv3Manifest({ name: "Wallet" })), { developer: rsaKey() });
    const staged = await library.stage({ source: "crx", bytes, fileName: null });
    const { id: extensionId } = await library.commit(staged.stageId, { groupIds: [group.id] });
    const profile = await postJson<ProfileSummary>(harness.base, "/api/profiles", { name: "Mover", deviceProfileId: "dev-desktop" });
    await postJson(harness.base, `/api/profiles/${profile.id}/launch`);

    const renamed = await patchProfile(profile.id, { name: "Mover two" });
    expect(renamed.liveLoad).toBeUndefined();

    const moved = await patchProfile(profile.id, { groupId: group.id });

    expect(moved.groupId).toBe(group.id);
    expect(moved.liveLoad).toEqual([
      { profileId: profile.id, profileName: "Mover two", extensionId, status: "loaded", message: null },
    ]);
    const loaded = await fakeLoadedExtensions(await harness.socketOf(profile.id));
    expect(loaded.map((extension) => extension.id)).toEqual([extensionId]);
  }, 60_000);
});
