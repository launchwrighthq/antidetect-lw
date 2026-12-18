// The core side of agent-display spec 2.2, 2.7 and 2.8 (R1, R3, R4, R5, R7) on
// a running core with the fake engine. A stub of the hidden display facts sets
// the form and the gaps of the host; the fake engine records each move.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createEngineHost, EngineCallError, type EngineClient, type EngineHost, type EngineLaunchOptions } from "@antidetect/engine-host";
import { fakeDesktopPresence, NO_DESKTOP_PRESENCE_SWITCH } from "@antidetect/fake-engine";
import { createToolDispatcher, type ToolDispatcher } from "@antidetect/mcp";
import { profileLifecycle, profileNameReader, sessionResolver, type HiddenDisplays, type HiddenForm, type ProfileSummary } from "../src/index.ts";
import { harnessLifecycle, requestJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

const UI = { "x-antidetect-via": "ui" };

function text(result: CallToolResult): string {
  const first = result.content[0];
  return first?.type === "text" ? first.text : "";
}

function ok<T = Record<string, unknown>>(result: CallToolResult): T {
  expect(result.isError, text(result)).toBeFalsy();
  return result.structuredContent as T;
}

function failed(result: CallToolResult): string {
  expect(result.isError, JSON.stringify(result.structuredContent)).toBe(true);
  return text(result);
}

async function post(base: string, path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${base}${path}`, { method: "POST", headers });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe("agent display and the live move", () => {
  let dir: string;
  let harness: CoreHarness;
  let tools: ToolDispatcher;
  let launches: EngineLaunchOptions[];
  let form: HiddenForm;
  let gap: string | null;
  let desktopGap: string | null;
  let olderEngine: boolean;
  // Runs after the engine moved and before the core reads the answer.
  let afterMove: (() => Promise<void>) | undefined;

  const displays: HiddenDisplays = {
    formFor: async () => form,
    gapFor: async () => gap,
    desktopGap: () => desktopGap,
  };

  function recordingHost(): EngineHost {
    return {
      launch: async (options) => {
        launches.push(options);
        const host = createEngineHost(olderEngine ? { engineArgs: [NO_DESKTOP_PRESENCE_SWITCH] } : {});
        const engine = await host.launch(options);
        const client: EngineClient = {
          call: async (method, params) => {
            const answer = await engine.client.call(method, params);
            if (method === "setDesktopPresence") await afterMove?.();
            return answer;
          },
          close: () => engine.client.close(),
        };
        return { ...engine, client };
      },
    };
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-agent-display-"));
    launches = [];
    form = "in_place";
    gap = null;
    desktopGap = null;
    olderEngine = false;
    afterMove = undefined;
    harness = await startCoreHarness(dir, undefined, { wrapEngineHost: recordingHost, hiddenDisplays: displays });
    tools = createToolDispatcher(sessionResolver({ sessions: harness.sessions, profileNames: profileNameReader(harness.db), engine: "fake" }), {
      profiles: profileLifecycle(harnessLifecycle(harness)),
    });
  });

  afterEach(async () => {
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function profile(name: string): Promise<string> {
    const reply = await requestJson<ProfileSummary>(harness.base, "POST", "/api/profiles", { name, deviceProfileId: "dev-desktop" });
    return reply.body.id;
  }

  async function setAgentDisplay(value: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
    return requestJson(harness.base, "PATCH", "/api/settings", { agentDisplay: value });
  }

  async function summaryDisplay(id: string): Promise<unknown> {
    return (await requestJson<ProfileSummary>(harness.base, "GET", `/api/profiles/${id}`)).body.display;
  }

  function runningRow(id: string): string | undefined {
    const row = harness.db.prepare("SELECT display FROM running_profiles WHERE profile_id = ?").get(id) as { display: string } | undefined;
    return row?.display;
  }

  describe("the agentDisplay setting (R1)", () => {
    it("reads hidden by default, saves the three values and refuses another with invalid_setting", async () => {
      const settings = await requestJson(harness.base, "GET", "/api/settings");
      expect(settings.body).toMatchObject({ agentDisplay: "hidden", hiddenDisplayGap: null });
      for (const value of ["auto", "visible", "hidden"]) {
        expect((await setAgentDisplay(value)).body.agentDisplay).toBe(value);
      }
      for (const value of ["Auto", "sometimes", 1, null]) {
        expect(await setAgentDisplay(value)).toMatchObject({ status: 422, body: { code: "invalid_setting", setting: "agentDisplay" } });
      }
      expect((await requestJson(harness.base, "GET", "/api/settings")).body.agentDisplay).toBe("hidden");
    });

    it("gives the reason of a host with no hidden display, and ignores it in a PATCH", async () => {
      gap = "a hidden display is not available: no kwin_wayland on PATH";
      expect((await requestJson(harness.base, "GET", "/api/settings")).body.hiddenDisplayGap).toBe(gap);
      const patched = await requestJson(harness.base, "PATCH", "/api/settings", { hiddenDisplayGap: null, agentDisplay: "auto" });
      expect(patched.body).toMatchObject({ hiddenDisplayGap: gap, agentDisplay: "auto" });
    });
  });

  describe("launch_profile with no display (R3)", () => {
    it("follows hidden, auto and visible, and an explicit display wins", async () => {
      const id = await profile("Agent");
      const cases: Array<[string, Record<string, unknown>, string]> = [
        ["hidden", {}, "hidden"],
        ["auto", {}, "hidden"],
        ["visible", {}, "visible"],
        ["hidden", { display: "visible" }, "visible"],
        ["visible", { display: "hidden" }, "hidden"],
      ];
      for (const [setting, args, expected] of cases) {
        await setAgentDisplay(setting);
        const result = ok(await tools.call("launch_profile", { profile: id, startPages: false, ...args }));
        expect(result, `${setting} ${JSON.stringify(args)}`).toEqual({ id, name: "Agent", display: expected, startPagesOpened: 0 });
        expect(launches.at(-1)!.offDesktop === true).toBe(expected === "hidden");
        expect(launches.at(-1)!.display).toBeUndefined();
        ok(await tools.call("stop_profile", { profile: id }));
      }
    });

    it("opens visible with displayReason on a host with no hidden display", async () => {
      const id = await profile("Agent");
      gap = "a hidden display is not available: the host is win32, not Linux";
      form = "private_screen";
      const result = ok(await tools.call("launch_profile", { profile: id, startPages: false }));
      expect(result).toEqual({ id, name: "Agent", display: "visible", displayReason: gap, startPagesOpened: 0 });
      expect(launches.at(-1)!.display).toBeUndefined();
      expect(launches.at(-1)!.offDesktop).toBeUndefined();
    });
  });

  describe("show_profile and hide_profile (R4)", () => {
    it("Auto: an agent launch starts off the desktop, then shows and hides live in one process", async () => {
      await setAgentDisplay("auto");
      const id = await profile("Agent");
      ok(await tools.call("launch_profile", { profile: id, startPages: false }));
      const session = harness.sessions.get(id)!;
      const socket = await harness.socketOf(id);
      expect((await fakeDesktopPresence(socket)).startedOn).toBe(false);

      expect(ok(await tools.call("show_profile", { profile: id }))).toEqual({ id, display: "visible", restarted: false });
      expect(await summaryDisplay(id)).toBe("visible");
      expect(ok(await tools.call("hide_profile", { profile: id }))).toEqual({ id, display: "hidden" });
      expect(ok(await tools.call("hide_profile", { profile: id }))).toEqual({ id, display: "hidden" });
      expect(await summaryDisplay(id)).toBe("hidden");
      expect(harness.sessions.get(id)).toBe(session);
      expect(launches).toHaveLength(1);
      expect(await fakeDesktopPresence(socket)).toEqual({ startedOn: false, onDesktop: false, calls: [true, false] });
    });

    it("refuses show_profile while the setting is hidden, and either tool on a profile that does not run", async () => {
      const id = await profile("Agent");
      ok(await tools.call("launch_profile", { profile: id, startPages: false }));
      expect(failed(await tools.call("show_profile", { profile: id }))).toMatch(/^show_not_allowed: .*press Show.*choose Auto/);
      expect(harness.sessions.get(id)?.display).toBe("hidden");

      await setAgentDisplay("auto");
      const idle = await profile("Idle");
      expect(failed(await tools.call("show_profile", { profile: idle }))).toMatch(/^not_launched: /);
      expect(failed(await tools.call("hide_profile", { profile: idle }))).toMatch(/^not_launched: /);
    });

    it("refuses hide_profile on a window that a person opened", async () => {
      const id = await profile("Person");
      expect((await post(harness.base, `/api/profiles/${id}/launch`, UI)).status).toBe(200);
      expect(failed(await tools.call("hide_profile", { profile: id }))).toMatch(/^not_agent_session: /);
      expect(harness.sessions.get(id)?.display).toBe("visible");
    });

    it("answers engine_too_old for a hide on an engine without the live move, with the version that has it", async () => {
      olderEngine = true;
      await setAgentDisplay("auto");
      const id = await profile("Agent");
      ok(await tools.call("launch_profile", { profile: id, display: "visible", startPages: false }));
      expect(failed(await tools.call("hide_profile", { profile: id }))).toMatch(/^engine_too_old: .*159\.0\.8154\.58/);
      expect(harness.sessions.get(id)?.display).toBe("visible");
    });

    it("answers display_unavailable for a hide on a host with no desktop session", async () => {
      await setAgentDisplay("auto");
      const id = await profile("Agent");
      ok(await tools.call("launch_profile", { profile: id, display: "visible", startPages: false }));
      desktopGap = "the core environment has no WAYLAND_DISPLAY and no DISPLAY";
      expect(failed(await tools.call("hide_profile", { profile: id }))).toMatch(/^display_unavailable: .*no WAYLAND_DISPLAY/);
    });
  });

  describe("POST /show and /hide (R5)", () => {
    it("moves a UI session live and updates the summary, the running record and the restore set", async () => {
      const id = await profile("Person");
      expect((await post(harness.base, `/api/profiles/${id}/launch`, UI)).status).toBe(200);
      const pid = harness.sessions.get(id)!.pid;
      expect(runningRow(id)).toBe("visible");

      expect(await post(harness.base, `/api/profiles/${id}/hide`, UI)).toEqual({ status: 200, body: { id, display: "hidden" } });
      expect(await post(harness.base, `/api/profiles/${id}/hide`, UI)).toEqual({ status: 200, body: { id, display: "hidden" } });
      expect([await summaryDisplay(id), runningRow(id), harness.sessions.get(id)!.pid]).toEqual(["hidden", "hidden", pid]);

      const shown = await post(harness.base, `/api/profiles/${id}/show`, UI);
      expect(shown).toMatchObject({ status: 200, body: { display: "visible", restarted: false } });
      expect([await summaryDisplay(id), runningRow(id), harness.sessions.get(id)!.pid]).toEqual(["visible", "visible", pid]);

      await post(harness.base, `/api/profiles/${id}/hide`, UI);
      const stopAll = await requestJson<{ batchId: string }>(harness.base, "POST", "/api/running/stop");
      expect(stopAll.status).toBe(202);
      await expect.poll(async () => (await requestJson<{ profiles?: Array<{ id: string; display: string }> } | null>(harness.base, "GET", "/api/restore-set")).body?.profiles).toEqual([
        { id, name: "Person", display: "hidden" },
      ]);
      expect(launches).toHaveLength(1);
    });

    it("records a live show from the UI of a session that had no running row", async () => {
      const id = await profile("Agent");
      expect((await post(harness.base, `/api/profiles/${id}/launch`)).status).toBe(200);
      await post(harness.base, `/api/profiles/${id}/hide`);
      expect(runningRow(id)).toBeUndefined();
      expect((await post(harness.base, `/api/profiles/${id}/show`, UI)).body).toMatchObject({ display: "visible", restarted: false });
      expect(runningRow(id)).toBe("visible");
    });

    it("answers 409 not_launched for a hide of a profile that does not run", async () => {
      const id = await profile("Idle");
      expect(await post(harness.base, `/api/profiles/${id}/hide`)).toMatchObject({ status: 409, body: { code: "not_launched" } });
    });

    it("answers 409 engine_too_old for a hide on an older engine", async () => {
      olderEngine = true;
      const id = await profile("Old");
      await post(harness.base, `/api/profiles/${id}/launch`);
      const refused = await post(harness.base, `/api/profiles/${id}/hide`);
      expect(refused).toMatchObject({ status: 409, body: { code: "engine_too_old", liveMoveVersion: "159.0.8154.58" } });
    });
  });

  describe("the hidden form of 2.8 (R7)", () => {
    it("a show restarts a session on the private screen, as today", async () => {
      form = "private_screen";
      const id = await profile("Screen");
      await requestJson(harness.base, "POST", `/api/profiles/${id}/launch`, { display: "hidden" });
      expect(launches.at(-1)!.display).toEqual({ width: 1920, height: 1080 });
      const pid = harness.sessions.get(id)!.pid;
      expect((await post(harness.base, `/api/profiles/${id}/show`)).body).toMatchObject({ display: "visible", restarted: true });
      expect(harness.sessions.get(id)!.pid).not.toBe(pid);
      expect(launches).toHaveLength(2);
    });

    it("a show restarts an in-place session of an engine without the live move", async () => {
      olderEngine = true;
      const id = await profile("Old");
      await requestJson(harness.base, "POST", `/api/profiles/${id}/launch`, { display: "hidden" });
      expect(launches.at(-1)!.offDesktop).toBe(true);
      expect((await post(harness.base, `/api/profiles/${id}/show`)).body).toMatchObject({ display: "visible", restarted: true });
      expect(launches).toHaveLength(2);
      expect(launches[1]!.offDesktop).toBeUndefined();
    });

    it("a show restart keeps the agent traits of an agent session", async () => {
      olderEngine = true;
      await setAgentDisplay("auto");
      const id = await profile("Old");
      ok(await tools.call("launch_profile", { profile: id, startPages: false }));
      expect(ok(await tools.call("show_profile", { profile: id }))).toEqual({ id, display: "visible", restarted: true });
      expect(launches[1]!.formFill).toBe(false);
      expect(harness.sessions.get(id)!.agentSession).toBe(true);
    });

    it("a show on a host with no desktop session is display_unavailable and keeps the session", async () => {
      form = "private_screen";
      const id = await profile("Server");
      await requestJson(harness.base, "POST", `/api/profiles/${id}/launch`, { display: "hidden" });
      desktopGap = "the core environment has no WAYLAND_DISPLAY and no DISPLAY";
      expect(await post(harness.base, `/api/profiles/${id}/show`)).toMatchObject({ status: 422, body: { code: "display_unavailable" } });
      expect(harness.sessions.get(id)?.display).toBe("hidden");
      expect(launches).toHaveLength(1);
    });

    it("a show of an idle profile starts a browser and says restarted, and a show of a visible one changes nothing", async () => {
      const id = await profile("Idle");
      expect((await post(harness.base, `/api/profiles/${id}/show`)).body).toMatchObject({ display: "visible", restarted: true });
      expect((await post(harness.base, `/api/profiles/${id}/show`)).body).toMatchObject({ display: "visible", restarted: false });
      expect(launches).toHaveLength(1);
    });
  });

  describe("a move that meets another event", () => {
    it("after a lost answer, the next show and hide ask the engine again", async () => {
      const id = await profile("Late");
      await requestJson(harness.base, "POST", `/api/profiles/${id}/launch`, {});
      const socket = harness.sessions.get(id)!.socketPath!;
      afterMove = async () => {
        throw new EngineCallError("timeout", "setDesktopPresence got no answer");
      };
      expect(await post(harness.base, `/api/profiles/${id}/hide`)).toMatchObject({ status: 503, body: { code: "display_failed" } });
      expect((await fakeDesktopPresence(socket)).onDesktop).toBe(false);
      afterMove = undefined;
      expect((await post(harness.base, `/api/profiles/${id}/show`)).body).toMatchObject({ display: "visible", restarted: false });
      expect((await fakeDesktopPresence(socket)).onDesktop).toBe(true);
      expect(launches).toHaveLength(1);
    });

    it("a stop during a show wins: the profile stays stopped", async () => {
      const id = await profile("Stopped");
      await requestJson(harness.base, "POST", `/api/profiles/${id}/launch`, { display: "hidden" });
      afterMove = async () => {
        afterMove = undefined;
        await harness.sessions.stop(id);
      };
      expect(await post(harness.base, `/api/profiles/${id}/show`, UI)).toMatchObject({ status: 409, body: { code: "not_launched" } });
      expect(harness.sessions.get(id)).toBeUndefined();
      expect(launches).toHaveLength(1);
    });

    it("a person's hide of an agent session adds no row to the running record, and a show adds one", async () => {
      const id = await profile("Agent");
      ok(await tools.call("launch_profile", { profile: id, display: "visible", startPages: false }));
      await post(harness.base, `/api/profiles/${id}/hide`, UI);
      expect(runningRow(id)).toBeUndefined();
      await post(harness.base, `/api/profiles/${id}/show`, UI);
      expect(runningRow(id)).toBe("visible");
    });

    it("an agent hides again what it showed, and not a window that a person opened", async () => {
      await setAgentDisplay("auto");
      const id = await profile("Api");
      await requestJson(harness.base, "POST", `/api/profiles/${id}/launch`, { display: "hidden" });
      expect(failed(await tools.call("hide_profile", { profile: id }))).toMatch(/^not_agent_session: /);
      ok(await tools.call("show_profile", { profile: id }));
      expect(ok(await tools.call("hide_profile", { profile: id }))).toEqual({ id, display: "hidden" });
    });
  });
});
