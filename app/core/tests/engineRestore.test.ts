// POST /api/profiles/:id/engine-snapshot/restore (engine-version-updates spec
// 2.9, D13). The restore swaps the snapshot and the user-data-dir, pins the
// snapshot major, names both paths, and refuses while the profile runs. The
// harness runs the fake engines 141, 152 and 159.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { takeSnapshot } from "../src/engineSnapshot.ts";
import { startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

describe("engine snapshot restore", () => {
  let dir: string;
  let harness: CoreHarness;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-restore-"));
    harness = await startCoreHarness(dir);
  });

  afterEach(async () => {
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function post(path: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await fetch(`${harness.base}${path}`, { method: "POST" });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  // A profile whose data is on 159, with a snapshot of its 141 data.
  async function upgradedProfile(): Promise<{ id: string; userDataDir: string }> {
    const response = await fetch(`${harness.base}/api/profiles`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Upgraded", deviceProfileId: "dev-desktop" }),
    });
    const { id } = (await response.json()) as { id: string };
    const { userDataDir } = (await harness.profiles.get(id))!;
    await writeFile(join(userDataDir, "Last Version"), "141.0.7390.54");
    await writeFile(join(userDataDir, "marker"), "old");
    await takeSnapshot({ dataRoot: dir, profileId: id, userDataDir, version: "141.0.7390.54", now: new Date() });
    await writeFile(join(userDataDir, "Last Version"), "159.0.8154.58");
    await writeFile(join(userDataDir, "marker"), "new");
    return { id, userDataDir };
  }

  it("swaps the folders, pins 141 and names both paths", async () => {
    const { id, userDataDir } = await upgradedProfile();
    const before = (await (await fetch(`${harness.base}/api/profiles/${id}`)).json()) as { engine: { snapshot: { version: string } | null } };
    expect(before.engine.snapshot?.version).toBe("141.0.7390.54");

    const restored = await post(`/api/profiles/${id}/engine-snapshot/restore`);
    expect(restored.status).toBe(200);
    const snapshotPath = join(dir, "engine-snapshots", id, "141.0.7390.54");
    expect(restored.body).toEqual({
      version: "141.0.7390.54",
      major: 141,
      restoredFrom: snapshotPath,
      replacedPath: `${snapshotPath}.replaced`,
    });
    expect(await readFile(join(userDataDir, "marker"), "utf8")).toBe("old");
    expect(await readFile(join(userDataDir, "Last Version"), "utf8")).toBe("141.0.7390.54");
    expect(await readFile(join(`${snapshotPath}.replaced`, "marker"), "utf8")).toBe("new");

    const detail = (await (await fetch(`${harness.base}/api/profiles/${id}`)).json()) as {
      options: { engineMajor: number | null };
      engine: { mode: string; major: number; dataVersion: string; snapshot: unknown };
    };
    expect(detail.options.engineMajor).toBe(141);
    expect(detail.engine).toMatchObject({ mode: "pinned", major: 141, dataVersion: "141.0.7390.54", snapshot: null });
  });

  it("refuses while the profile runs and leaves both folders as they are", async () => {
    const { id, userDataDir } = await upgradedProfile();
    expect((await post(`/api/profiles/${id}/launch`)).status).toBe(200);

    const refused = await post(`/api/profiles/${id}/engine-snapshot/restore`);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("profile_running");
    expect(await readFile(join(userDataDir, "marker"), "utf8")).toBe("new");
    expect(await readFile(join(dir, "engine-snapshots", id, "141.0.7390.54", "marker"), "utf8")).toBe("old");
    await post(`/api/profiles/${id}/stop`);
  });

  it("answers 404 for a profile with no snapshot", async () => {
    const response = await fetch(`${harness.base}/api/profiles`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Fresh", deviceProfileId: "dev-desktop" }),
    });
    const { id } = (await response.json()) as { id: string };
    const missing = await post(`/api/profiles/${id}/engine-snapshot/restore`);
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe("no_snapshot");
  });
});
