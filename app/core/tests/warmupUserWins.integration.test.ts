// The user wins (profile-warmup spec 2.12, D13, R6). Stop and Show during a
// warm-up session end it with stopped_by_user, then act as today. A due session
// of a profile that runs for the user waits. A delete during a session stops it
// and ends the profile's plan rows. The core runs the fake engine and a fake clock.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WarmupPlan, WarmupPlanDetail, WarmupSession } from "@antidetect/contracts";
import { createFakeClock } from "../src/warmup/clock.ts";
import { createWarmupProfile, startCoreHarness, tickWarmup, waitFor, type CoreHarness } from "./support/coreHarness.ts";

// 10:00 in Berlin, inside the default window.
const START = new Date("2026-11-23T09:00:00.000Z");
const WAIT_MS = 30_000;

describe("warm-up and the user (D13, R6)", () => {
  let dir: string;
  let core: CoreHarness;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-warmup-user-"));
    core = await startCoreHarness(dir, undefined, { warmup: { clock: createFakeClock(START), exitCountry: "DE" } });
  });

  afterEach(async () => {
    await core.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function request<T>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
    const response = await fetch(`${core.base}${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: (text === "" ? undefined : JSON.parse(text)) as T };
  }

  async function createPlan(profileIds: string[], days = 2): Promise<string> {
    const reply = await request<WarmupPlan>("POST", "/api/warmup/plans", { profileIds, days });
    expect(reply.status).toBe(201);
    return reply.body.id;
  }

  async function sessionsOf(planId: string, profileId: string): Promise<WarmupSession[]> {
    const detail = await request<WarmupPlanDetail>("GET", `/api/warmup/plans/${planId}`);
    return detail.body.sessions.filter((session) => session.profileId === profileId).sort((a, b) => a.day - b.day);
  }

  async function startSession(profileId: string): Promise<void> {
    await tickWarmup(core);
    await waitFor(() => core.warmup!.plans.isWarmupSession(profileId) && core.sessions.get(profileId) !== undefined, "the warm-up session", WAIT_MS);
  }

  it("Stop during a session ends it with stopped_by_user, then stops the profile", async () => {
    const id = await createWarmupProfile(core.base);
    const planId = await createPlan([id]);
    await startSession(id);
    expect(core.sessions.get(id)!.display).toBe("hidden");

    const stopped = await request<{ id: string; tileStatus: string }>("POST", `/api/profiles/${id}/stop`);
    expect(stopped.status).toBe(200);
    expect(stopped.body).toMatchObject({ id, tileStatus: "idle" });
    expect(core.sessions.get(id)).toBeUndefined();
    const [today, tomorrow] = await sessionsOf(planId, id);
    expect(today).toMatchObject({ state: "stopped", stopReason: "stopped_by_user" });
    expect(tomorrow!.state).toBe("due");
  }, 60_000);

  it("Show during a session ends it with stopped_by_user, then relaunches visible", async () => {
    const id = await createWarmupProfile(core.base);
    const planId = await createPlan([id]);
    await startSession(id);

    const shown = await request<{ sessionId: string; display: string }>("POST", `/api/profiles/${id}/show`);
    expect(shown.status).toBe(200);
    expect(shown.body.display).toBe("visible");
    expect(core.sessions.get(id)!.display).toBe("visible");
    expect(core.warmup!.plans.isWarmupSession(id)).toBe(false);
    expect((await sessionsOf(planId, id))[0]).toMatchObject({ state: "stopped", stopReason: "stopped_by_user" });
    await request("POST", `/api/profiles/${id}/stop`);
  }, 60_000);

  it("a due session of a profile the user runs waits until the user stops it", async () => {
    const id = await createWarmupProfile(core.base);
    expect((await request("POST", `/api/profiles/${id}/launch`, { display: "visible" })).status).toBe(200);
    const planId = await createPlan([id]);

    await tickWarmup(core);
    expect(core.warmup!.plans.isWarmupSession(id)).toBe(false);
    expect((await sessionsOf(planId, id))[0]!.state).toBe("due");
    expect(core.sessions.get(id)!.display).toBe("visible");

    await request("POST", `/api/profiles/${id}/stop`);
    await startSession(id);
    expect(core.sessions.get(id)!.display).toBe("hidden");
    await request("POST", `/api/warmup/plans/${planId}/stop`, {});
    await waitFor(() => core.sessions.get(id) === undefined, "the warm-up session stop", WAIT_MS);
  }, 60_000);

  it("R6: a delete during a session stops it and ends the plan rows of that profile", async () => {
    const id = await createWarmupProfile(core.base, { name: "gone" });
    const other = await createWarmupProfile(core.base, { name: "stays" });
    const planId = await createPlan([id, other], 3);
    await startSession(id);

    const removed = await request("DELETE", `/api/profiles/${id}`);
    expect(removed.status).toBe(204);
    expect(core.sessions.get(id)).toBeUndefined();
    expect(core.warmup!.plans.isWarmupSession(id)).toBe(false);
    const rows = await sessionsOf(planId, id);
    expect(rows.every((session) => session.state === "stopped" && session.stopReason === "stopped_by_user")).toBe(true);
    expect((await sessionsOf(planId, other)).every((session) => session.state === "due" || session.state === "running" || session.state === "claimed")).toBe(true);
    // The delete moved the profile to the trash (organisation spec 2.7).
    expect((await request("GET", `/api/profiles/${id}`)).status).toBe(200);
  }, 60_000);
});
