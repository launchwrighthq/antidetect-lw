// Ephemeral profiles of python-client spec 2.5 (D4, R3) through the running
// core on the reference fake engine. An ephemeral profile goes with its row,
// user-data-dir, proxy row, keychain entry and window icon on stop, on engine
// exit and at the next core start. A normal profile survives a stop.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInMemoryKeychain, type KeychainStore } from "@antidetect/proxy";
import type { ProfileDetail, ProfileSummary } from "../src/index.ts";
import { crashEngine, postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

const PROXY = { type: "HTTP", host: "203.0.113.9", port: 8080, username: "u1", password: "fake-secret" };

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function until(check: () => Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("ephemeral profiles", () => {
  let dir: string;
  let keychain: KeychainStore;
  let removedIcons: string[];
  // A test holds a delete in the window icon step until it resolves this.
  let iconGate: Promise<void>;
  let harness: CoreHarness;

  async function start(): Promise<void> {
    harness = await startCoreHarness(dir, undefined, {
      keychain,
      removeWindowIcon: async (profileId) => {
        removedIcons.push(profileId);
        await iconGate;
      },
    });
  }

  interface Created {
    summary: ProfileSummary;
    userDataDir: string;
    credentialKey: string;
  }

  async function createEphemeral(): Promise<Created> {
    const summary = await postJson<ProfileSummary>(harness.base, "/api/profiles", {
      ephemeral: true,
      deviceProfileId: "dev-desktop",
      proxy: PROXY,
    });
    const detail = (await (await fetch(`${harness.base}/api/profiles/${summary.id}`)).json()) as ProfileDetail;
    const credentialKey = `proxy/${detail.proxy!.id}/password`;
    expect(await keychain.get(credentialKey)).toBe("fake-secret");
    return { summary, userDataDir: join(dir, "user-data", summary.id), credentialKey };
  }

  async function expectGone(created: Created): Promise<void> {
    expect(await harness.profiles.get(created.summary.id)).toBeNull();
    expect(await exists(created.userDataDir)).toBe(false);
    expect(await keychain.get(created.credentialKey)).toBeNull();
    expect(removedIcons).toContain(created.summary.id);
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-ephemeral-"));
    keychain = createInMemoryKeychain();
    removedIcons = [];
    iconGate = Promise.resolve();
    await start();
  });

  afterEach(async () => {
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("names a profile ephemeral-<short id> and marks it in the summary", async () => {
    const { summary, userDataDir } = await createEphemeral();
    expect(summary.name).toMatch(/^ephemeral-[0-9a-f]{8}$/);
    expect(summary.ephemeral).toBe(true);
    expect(await exists(userDataDir)).toBe(true);
    const listed = (await (await fetch(`${harness.base}/api/profiles`)).json()) as ProfileSummary[];
    expect(listed.find((profile) => profile.id === summary.id)?.ephemeral).toBe(true);
  });

  it("deletes the profile and its data on stop", async () => {
    const created = await createEphemeral();
    await postJson(harness.base, `/api/profiles/${created.summary.id}/launch`);
    const stopped = await postJson<ProfileSummary>(harness.base, `/api/profiles/${created.summary.id}/stop`);
    expect(stopped).toMatchObject({ id: created.summary.id, tileStatus: "idle", ephemeral: true });
    await expectGone(created);
    expect((await fetch(`${harness.base}/api/profiles/${created.summary.id}`)).status).toBe(404);
  });

  it("deletes the profile and its data when the engine process exits", async () => {
    const created = await createEphemeral();
    await postJson(harness.base, `/api/profiles/${created.summary.id}/launch`);
    crashEngine(harness.sessions.get(created.summary.id)!.pid);
    await until(async () => (await harness.profiles.get(created.summary.id)) === null, "the engine exit delete");
    await expectGone(created);
  });

  it("deletes a leftover ephemeral profile at the next core start and keeps a normal one", async () => {
    const created = await createEphemeral();
    const normal = await postJson<ProfileSummary>(harness.base, "/api/profiles", { name: "Keeper", deviceProfileId: "dev-desktop" });
    await postJson(harness.base, `/api/profiles/${created.summary.id}/launch`);
    // The core shutdown stops the engine but deletes nothing, as a crash would.
    await harness.service.stop();
    expect(await exists(created.userDataDir)).toBe(true);

    await start();
    await expectGone(created);
    expect((await harness.profiles.get(normal.id))?.name).toBe("Keeper");
  });

  it("keeps a normal profile and its folder on stop and on engine exit", async () => {
    const normal = await postJson<ProfileSummary>(harness.base, "/api/profiles", {
      name: "Normal",
      deviceProfileId: "dev-desktop",
      proxy: PROXY,
    });
    expect(normal.ephemeral).toBe(false);
    await postJson(harness.base, `/api/profiles/${normal.id}/launch`);
    const stopped = await postJson<ProfileSummary>(harness.base, `/api/profiles/${normal.id}/stop`);
    expect(stopped.tileStatus).toBe("idle");

    await postJson(harness.base, `/api/profiles/${normal.id}/launch`);
    crashEngine(harness.sessions.get(normal.id)!.pid);
    await until(async () => harness.sessions.get(normal.id) === undefined, "the engine exit");

    const detail = (await (await fetch(`${harness.base}/api/profiles/${normal.id}`)).json()) as ProfileDetail;
    expect(detail.name).toBe("Normal");
    expect(await exists(join(dir, "user-data", normal.id))).toBe(true);
    expect(await keychain.get(`proxy/${detail.proxy!.id}/password`)).toBe("fake-secret");
    expect(removedIcons).toEqual([]);
  });

  it("refuses a launch and a second delete while a delete runs", async () => {
    const created = await createEphemeral();
    const id = created.summary.id;
    await postJson(harness.base, `/api/profiles/${id}/launch`);
    let release!: () => void;
    iconGate = new Promise((resolve) => {
      release = resolve;
    });
    const stopping = postJson<ProfileSummary>(harness.base, `/api/profiles/${id}/stop`);
    await until(async () => removedIcons.includes(id), "the delete to start");

    expect((await fetch(`${harness.base}/api/profiles/${id}/launch`, { method: "POST" })).status).toBe(409);
    expect((await fetch(`${harness.base}/api/profiles/${id}`, { method: "DELETE" })).status).toBe(409);
    expect(harness.sessions.get(id)).toBeUndefined();

    release();
    await stopping;
    await expectGone(created);
  });

  it("deletes nothing while a session holds the profile", async () => {
    const created = await createEphemeral();
    await postJson(harness.base, `/api/profiles/${created.summary.id}/launch`);
    let ran = false;
    const done = await harness.sessions.whileIdle(created.summary.id, async () => {
      ran = true;
    });
    expect({ done, ran }).toEqual({ done: false, ran: false });
    expect(await exists(created.userDataDir)).toBe(true);
  });

  it("refuses a normal profile with no name", async () => {
    const response = await fetch(`${harness.base}/api/profiles`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceProfileId: "dev-desktop" }),
    });
    expect(response.status).toBe(400);
  });
});
