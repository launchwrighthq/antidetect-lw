// The hidden display API of hidden-display spec 2.5 to 2.7 (R1, R2, R7 to R11)
// through the running core on the reference fake engine. A wrapper around the
// fake engine host records each launch and close, and refuses a hidden launch
// the way the real engine host does on a host that lacks a tool.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HiddenDisplayFailedError,
  HiddenDisplayUnavailableError,
  type EngineHost,
  type EngineLaunchOptions,
} from "@antidetect/engine-host";
import type { LaunchDisplay } from "@antidetect/contracts";
import type { FocusAck, LaunchAck, ProfileDetail, ProfileSummary } from "../src/index.ts";
import { postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

interface Reply {
  status: number;
  body: Record<string, unknown>;
}

async function post(base: string, path: string, body?: unknown): Promise<Reply> {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function getJson<T>(base: string, path: string): Promise<T> {
  return (await (await fetch(`${base}${path}`)).json()) as T;
}

describe("hidden display API", () => {
  let dir: string;
  let harness: CoreHarness;
  let launches: EngineLaunchOptions[];
  let closes: number;
  // Set by a test: the error a hidden launch throws in place of the engine host.
  let hiddenRefusal: Error | undefined;
  // Set by a test: a launch waits for this promise before it starts the engine.
  let launchGate: Promise<void> | undefined;
  let launchesAtGate: number;

  function recordingHost(host: EngineHost): EngineHost {
    return {
      launch: async (options) => {
        if (options.display && hiddenRefusal) throw hiddenRefusal;
        if (launchGate) {
          launchesAtGate += 1;
          await launchGate;
        }
        launches.push(options);
        const engine = await host.launch(options);
        return {
          ...engine,
          close: async () => {
            closes += 1;
            await engine.close();
          },
        };
      },
    };
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-hidden-"));
    launches = [];
    closes = 0;
    hiddenRefusal = undefined;
    launchGate = undefined;
    launchesAtGate = 0;
    harness = await startCoreHarness(dir, undefined, { wrapEngineHost: recordingHost });
  });

  afterEach(async () => {
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function createProfile(deviceProfileId = "dev-desktop"): Promise<string> {
    const summary = await postJson<ProfileSummary>(harness.base, "/api/profiles", { name: "hidden-test", deviceProfileId });
    return summary.id;
  }

  async function displayOf(id: string): Promise<{ list: LaunchDisplay | null; detail: LaunchDisplay | null }> {
    const list = await getJson<ProfileSummary[]>(harness.base, "/api/profiles");
    const detail = await getJson<ProfileDetail>(harness.base, `/api/profiles/${id}`);
    return { list: list.find((profile) => profile.id === id)!.display, detail: detail.display };
  }

  it("R1: no body, {} and visible launch visible as today", async () => {
    const id = await createProfile();
    for (const body of [undefined, {}, { display: "visible" }]) {
      const reply = await post(harness.base, `/api/profiles/${id}/launch`, body);
      expect(reply.status).toBe(200);
      expect(reply.body).toEqual({
        sessionId: expect.any(String),
        display: "visible",
        warnings: [],
        startPages: { opened: [], skipped: [], failed: [] },
        cdp: null,
        engineVersion: expect.any(String),
      });
      expect(launches.at(-1)!.display).toBeUndefined();
      await postJson(harness.base, `/api/profiles/${id}/stop`);
    }
    expect(launches).toHaveLength(3);
  });

  it("R2 and R5: hidden launches with the private screen size; another value is 422 invalid_display", async () => {
    const id = await createProfile();
    for (const display of ["headless", "Hidden", 1, null]) {
      const reply = await post(harness.base, `/api/profiles/${id}/launch`, { display });
      expect(reply.status).toBe(422);
      expect(reply.body.code).toBe("invalid_display");
    }
    const notObject = await post(harness.base, `/api/profiles/${id}/launch`, ["hidden"]);
    expect(notObject).toMatchObject({ status: 422, body: { code: "invalid_display" } });
    expect(launches).toHaveLength(0);

    const ack = await postJson<LaunchAck>(harness.base, `/api/profiles/${id}/launch`, { display: "hidden" });
    expect(ack.display).toBe("hidden");
    expect(launches[0]!.display).toEqual({ width: 1920, height: 1080 });
  });

  it("R5: a hidden mobile profile gets a screen grown to the phone-shaped window", async () => {
    const id = await createProfile("dev-mobile");
    await postJson<LaunchAck>(harness.base, `/api/profiles/${id}/launch`, { display: "hidden" });
    expect(launches[0]!.window.size).toEqual({ width: 412, height: 1003 });
    expect(launches[0]!.display).toEqual({ width: 412, height: 1003 });
  });

  it("R7: list and detail report hidden, visible and null per session state", async () => {
    const id = await createProfile();
    expect(await displayOf(id)).toEqual({ list: null, detail: null });
    await postJson(harness.base, `/api/profiles/${id}/launch`, { display: "hidden" });
    expect(await displayOf(id)).toEqual({ list: "hidden", detail: "hidden" });
    await postJson(harness.base, `/api/profiles/${id}/stop`);
    expect(await displayOf(id)).toEqual({ list: null, detail: null });
    await postJson(harness.base, `/api/profiles/${id}/launch`);
    expect(await displayOf(id)).toEqual({ list: "visible", detail: "visible" });
  });

  it("R8: focus on a hidden profile replies its display and starts or stops nothing", async () => {
    const id = await createProfile();
    const idle = await post(harness.base, `/api/profiles/${id}/focus`);
    expect(idle).toMatchObject({ status: 409, body: { code: "not_launched" } });

    const ack = await postJson<LaunchAck>(harness.base, `/api/profiles/${id}/launch`, { display: "hidden" });
    const focus = await postJson<FocusAck>(harness.base, `/api/profiles/${id}/focus`);
    expect(focus).toEqual({ id, display: "hidden" });
    expect(launches).toHaveLength(1);
    expect(closes).toBe(0);
    expect(harness.sessions.get(id)?.sessionId).toBe(ack.sessionId);
    expect(harness.sessions.focused()?.profileId).toBe(id);
  });

  it("R9: a launch of a running profile is 409 already_running with its display", async () => {
    const hidden = await createProfile();
    await postJson(harness.base, `/api/profiles/${hidden}/launch`, { display: "hidden" });
    const again = await post(harness.base, `/api/profiles/${hidden}/launch`);
    expect(again).toMatchObject({ status: 409, body: { code: "already_running", display: "hidden" } });

    const visible = await createProfile();
    await postJson(harness.base, `/api/profiles/${visible}/launch`);
    const hiddenOnVisible = await post(harness.base, `/api/profiles/${visible}/launch`, { display: "hidden" });
    expect(hiddenOnVisible).toMatchObject({ status: 409, body: { code: "already_running", display: "visible" } });
    expect(launches).toHaveLength(2);
  });

  it("R10: show restarts a hidden profile visible on the same profile folder", async () => {
    const id = await createProfile();
    await postJson<LaunchAck>(harness.base, `/api/profiles/${id}/launch`, { display: "hidden" });
    const hiddenPid = harness.sessions.get(id)!.pid;
    const shown = await postJson<LaunchAck>(harness.base, `/api/profiles/${id}/show`);
    expect(shown.display).toBe("visible");
    expect(harness.sessions.get(id)!.pid).not.toBe(hiddenPid);
    expect(closes).toBe(1);
    expect(launches).toHaveLength(2);
    expect(launches[1]!.display).toBeUndefined();
    expect(launches[1]!.userDataDir).toBe(launches[0]!.userDataDir);
    expect(await displayOf(id)).toEqual({ list: "visible", detail: "visible" });
  });

  it("R10: show is a no-op on a visible profile and launches an idle one visible", async () => {
    const id = await createProfile();
    const first = await postJson<LaunchAck>(harness.base, `/api/profiles/${id}/show`);
    expect(first.display).toBe("visible");
    expect(launches).toHaveLength(1);
    expect(launches[0]!.display).toBeUndefined();

    const again = await postJson<LaunchAck>(harness.base, `/api/profiles/${id}/show`);
    // The first show started a browser, the second one changed nothing.
    expect(first).toMatchObject({ restarted: true });
    expect(again).toEqual({ ...first, restarted: false });
    expect(launches).toHaveLength(1);
    expect(closes).toBe(0);
  });

  it("R10: show on a launching profile is the 409 of a launch", async () => {
    const id = await createProfile();
    let release: () => void = () => {};
    launchGate = new Promise((resolve) => {
      release = resolve;
    });
    const pending = post(harness.base, `/api/profiles/${id}/launch`, { display: "hidden" });
    await expect.poll(() => launchesAtGate).toBe(1);
    const show = await post(harness.base, `/api/profiles/${id}/show`);
    release();
    expect(show).toMatchObject({ status: 409, body: { code: "already_running", display: "hidden" } });
    expect((await pending).body.display).toBe("hidden");
  });

  it("R11: an unavailable hidden display is 422 display_unavailable naming the gap", async () => {
    const id = await createProfile();
    hiddenRefusal = new HiddenDisplayUnavailableError("a hidden launch needs kwin_wayland on PATH");
    const refused = await post(harness.base, `/api/profiles/${id}/launch`, { display: "hidden" });
    expect(refused).toMatchObject({
      status: 422,
      body: { code: "display_unavailable", message: expect.stringContaining("kwin_wayland") },
    });
    expect(await displayOf(id)).toEqual({ list: null, detail: null });

    const visible = await post(harness.base, `/api/profiles/${id}/launch`);
    expect(visible).toMatchObject({ status: 200, body: { display: "visible" } });
  });

  it("R11: a failed compositor is 503 display_failed with its log lines", async () => {
    const id = await createProfile();
    hiddenRefusal = new HiddenDisplayFailedError("the compositor socket did not appear in 10 s: kwin: no GPU");
    const failed = await post(harness.base, `/api/profiles/${id}/launch`, { display: "hidden" });
    expect(failed).toMatchObject({
      status: 503,
      body: { code: "display_failed", message: expect.stringContaining("kwin: no GPU") },
    });
    expect(harness.sessions.get(id)).toBeUndefined();
  });
});
