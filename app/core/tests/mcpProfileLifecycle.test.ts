// launch_profile, stop_profile, focus_profile and the launched argument of
// list_profiles (agent-windows-without-frames spec 2.4, R6 to R9), and
// delete_profile (agent-delete-profile spec), on a running core with the fake
// engine. The dispatcher gets the port that buildCore wires, over the core
// functions of the launch, stop, focus and delete routes.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { AutomationEndpointTimeoutError, HiddenDisplayFailedError, HiddenDisplayUnavailableError, type EngineHost, type EngineLaunchOptions } from "@antidetect/engine-host";
import { createToolDispatcher, type ProfileInfo, type ToolDispatcher } from "@antidetect/mcp";
import { allowAgentsGuard, CoreApi, profileLifecycle, profileNameReader, sessionResolver, type ProfileSummary } from "../src/index.ts";
import { harnessLifecycle, postJson, requestJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

const START_PAGES = ["https://start-one.example/", "https://start-two.example/"];

function text(result: CallToolResult): string {
  const first = result.content[0];
  return first?.type === "text" ? first.text : "";
}

function ok<T>(result: CallToolResult): T {
  expect(result.isError, text(result)).toBeFalsy();
  return result.structuredContent as T;
}

function failed(result: CallToolResult): string {
  expect(result.isError, JSON.stringify(result.structuredContent)).toBe(true);
  return text(result);
}

describe("profile lifecycle tools", () => {
  let dir: string;
  let harness: CoreHarness;
  let tools: ToolDispatcher;
  let launches: EngineLaunchOptions[];
  // Set by a test: the error a hidden launch throws in place of the engine host.
  let hiddenRefusal: Error | undefined;

  function recordingHost(host: EngineHost): EngineHost {
    return {
      launch: async (options) => {
        if (options.display && hiddenRefusal) throw hiddenRefusal;
        launches.push(options);
        return host.launch(options);
      },
    };
  }

  async function profile(name: string, body: Record<string, unknown> = {}): Promise<ProfileSummary> {
    return postJson<ProfileSummary>(harness.base, "/api/profiles", { name, deviceProfileId: "dev-desktop", ...body });
  }

  async function listed(args: Record<string, unknown>): Promise<ProfileInfo[]> {
    return ok<{ profiles: ProfileInfo[] }>(await tools.call("list_profiles", args)).profiles;
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-mcp-lifecycle-"));
    launches = [];
    hiddenRefusal = undefined;
    harness = await startCoreHarness(dir, undefined, { wrapEngineHost: recordingHost });
    const profileNames = profileNameReader(harness.db);
    const api = new CoreApi(harness.context);
    tools = createToolDispatcher(
      sessionResolver({ sessions: harness.sessions, profileNames, engine: "fake", queryProfiles: (query) => api.listProfiles(query) }),
      { profiles: profileLifecycle(harnessLifecycle(harness, api)) },
    );
  });

  afterEach(async () => {
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  describe("launch_profile (R6)", () => {
    it("starts a profile by exact name on the visible display, opens its start pages and focuses it", async () => {
      const first = await profile("First");
      const second = await profile("Second", { options: { startPages: START_PAGES } });
      await postJson(harness.base, `/api/profiles/${first.id}/launch`);
      expect((await requestJson(harness.base, "PATCH", "/api/settings", { agentDisplay: "visible" })).status).toBe(200);

      const result = ok(await tools.call("launch_profile", { profile: "Second" }));
      expect(result).toEqual({ id: second.id, name: "Second", display: "visible", startPagesOpened: 2 });
      expect(launches.at(-1)!.display).toBeUndefined();
      // A1: the profile option is on, and the agent launch still runs with the fill off.
      expect(launches.at(-1)!.formFill).toBe(false);
      await postJson(harness.base, `/api/profiles/${second.id}/stop`);
      await postJson(harness.base, `/api/profiles/${second.id}/launch`);
      expect(launches.at(-1)!.formFill).toBe(true);
      expect(harness.sessions.focused()?.profileId).toBe(second.id);
      const tabs = await harness.sessions.get(second.id)!.automation.listTabs();
      expect(tabs.map((tab) => tab.url)).toEqual(START_PAGES);
      const reply = await requestJson<{ display: string }>(harness.base, "GET", `/api/profiles/${second.id}`);
      expect(reply.body.display).toBe("visible");
    });

    it("starts a profile by id on the hidden display, with no start page when startPages is false", async () => {
      const created = await profile("Quiet", { options: { startPages: START_PAGES } });
      const result = ok(await tools.call("launch_profile", { profile: created.id, display: "hidden", startPages: false }));
      expect(result).toEqual({ id: created.id, name: "Quiet", display: "hidden", startPagesOpened: 0 });
      expect(launches.at(-1)!.display).toBeDefined();
      expect(harness.sessions.get(created.id)?.display).toBe("hidden");
      expect(harness.sessions.focused()?.profileId).toBe(created.id);
    });

    it("answers invalid_argument for no match, a shared name, a trashed profile and a missing profile", async () => {
      const twin = await profile("Twin");
      await profile("Twin");
      const trashed = await profile("Gone");
      expect((await requestJson(harness.base, "DELETE", `/api/profiles/${trashed.id}`)).status).toBe(204);

      expect(failed(await tools.call("launch_profile", { profile: "Nobody" }))).toBe(
        'invalid_argument: no profile "Nobody"; pass a profile id or an exact profile name',
      );
      expect(failed(await tools.call("launch_profile", { profile: "Twin" }))).toMatch(/^invalid_argument: profile name "Twin" matches /);
      expect(failed(await tools.call("launch_profile", { profile: trashed.id }))).toMatch(/^invalid_argument: /);
      expect(failed(await tools.call("launch_profile", {}))).toBe("profile must be a string");
      await expect(tools.run("launch_profile", { profile: "Nobody" })).rejects.toMatchObject({ code: "invalid_argument" });
      expect(launches).toEqual([]);
      // The id still starts one of two profiles that share a name.
      expect(ok<{ id: string }>(await tools.call("launch_profile", { profile: twin.id })).id).toBe(twin.id);
    });

    it("answers invalid_display for a display that is not visible or hidden", async () => {
      await profile("Alpha");
      for (const display of ["sideways", 7]) {
        expect(failed(await tools.call("launch_profile", { profile: "Alpha", display }))).toBe(
          `invalid_display: display ${JSON.stringify(display)} is not "visible" or "hidden"`,
        );
      }
      expect(launches).toEqual([]);
    });

    it("answers already_running for a profile that runs", async () => {
      const created = await profile("Alpha");
      ok(await tools.call("launch_profile", { profile: "Alpha" }));
      expect(failed(await tools.call("launch_profile", { profile: "Alpha", display: "visible" }))).toBe(
        `already_running: profile ${created.id} is already running`,
      );
      expect(harness.sessions.get(created.id)?.display).toBe("hidden");
    });

    it("answers display_unavailable, display_failed and automation_timeout from the engine host", async () => {
      const created = await profile("Alpha");
      hiddenRefusal = new HiddenDisplayUnavailableError("the hidden display needs kwin_wayland");
      expect(failed(await tools.call("launch_profile", { profile: "Alpha", display: "hidden" }))).toBe(
        "display_unavailable: the hidden display needs kwin_wayland",
      );
      hiddenRefusal = new HiddenDisplayFailedError("the private compositor did not start");
      expect(failed(await tools.call("launch_profile", { profile: "Alpha", display: "hidden" }))).toBe(
        "display_failed: the private compositor did not start",
      );
      hiddenRefusal = new AutomationEndpointTimeoutError(60_000);
      expect(failed(await tools.call("launch_profile", { profile: "Alpha", display: "hidden" }))).toMatch(
        /^automation_timeout: the engine did not open its automation endpoint within 60 s/,
      );
      expect(harness.sessions.get(created.id)).toBeUndefined();
    });
  });

  describe("stop_profile (R7)", () => {
    it("stops a running profile and accepts one that does not run", async () => {
      const created = await profile("Alpha");
      ok(await tools.call("launch_profile", { profile: "Alpha" }));
      expect(ok(await tools.call("stop_profile", { profile: "Alpha" }))).toEqual({ id: created.id, name: "Alpha" });
      expect(harness.sessions.get(created.id)).toBeUndefined();
      expect(ok(await tools.call("stop_profile", { profile: created.id }))).toEqual({ id: created.id, name: "Alpha" });
    });

    it("answers invalid_argument for no match", async () => {
      expect(failed(await tools.call("stop_profile", { profile: "Nobody" }))).toMatch(/^invalid_argument: /);
    });

    it("deletes an ephemeral profile, as the stop route does", async () => {
      const created = await profile("Temp", { ephemeral: true });
      ok(await tools.call("launch_profile", { profile: "Temp" }));
      ok(await tools.call("stop_profile", { profile: "Temp" }));
      expect((await requestJson(harness.base, "GET", `/api/profiles/${created.id}`)).status).toBe(404);
    });
  });

  describe("delete_profile (agent-delete-profile D1 to D5)", () => {
    const folderOf = async (id: string) => (await harness.profiles.get(id))!.userDataDir;
    const trashIds = async () => (await requestJson<{ id: string }[]>(harness.base, "GET", "/api/trash")).body.map((entry) => entry.id);

    it("moves a profile to the trash by default and keeps its folder", async () => {
      const created = await profile("Alpha");
      const folder = await folderOf(created.id);
      expect(ok(await tools.call("delete_profile", { profile: "Alpha" }))).toEqual({ id: created.id, name: "Alpha", trashed: true });
      expect(await trashIds()).toEqual([created.id]);
      expect(existsSync(folder)).toBe(true);
      expect(failed(await tools.call("delete_profile", { profile: "Alpha" }))).toMatch(/^invalid_argument: /);
    });

    it("deletes a profile and its folder with permanent true", async () => {
      const created = await profile("Gone");
      const folder = await folderOf(created.id);
      expect(ok(await tools.call("delete_profile", { profile: created.id, permanent: true }))).toEqual({ id: created.id, name: "Gone", trashed: false });
      expect(await trashIds()).toEqual([]);
      expect((await requestJson(harness.base, "GET", `/api/profiles/${created.id}`)).status).toBe(404);
      expect(existsSync(folder)).toBe(false);
    });

    it("stops a running profile before its delete", async () => {
      const created = await profile("Running");
      ok(await tools.call("launch_profile", { profile: "Running" }));
      expect(ok(await tools.call("delete_profile", { profile: "Running" }))).toEqual({ id: created.id, name: "Running", trashed: true });
      expect(harness.sessions.get(created.id)).toBeUndefined();
      expect(await trashIds()).toEqual([created.id]);
    });

    it("reports trashed false for an ephemeral profile, which skips the trash", async () => {
      const created = await profile("Temp", { ephemeral: true });
      expect(ok(await tools.call("delete_profile", { profile: "Temp" }))).toEqual({ id: created.id, name: "Temp", trashed: false });
      expect(await trashIds()).toEqual([]);
    });

    it("refuses a profile with Allow agents off over MCP, and deletes an open one", async () => {
      const closed = await profile("Closed");
      const automation = { allowAgents: true, connectors: { playwright: true, google: false, customHttp: false }, cdp: { enabled: false, humanInput: true }, extensions: true };
      const open = await profile("Open", { options: { automation } });
      const guarded = createToolDispatcher(sessionResolver({ sessions: harness.sessions, profileNames: profileNameReader(harness.db), engine: "fake" }), {
        agentGuard: allowAgentsGuard(harness.context.profileOptions, harness.db),
        profiles: profileLifecycle(harnessLifecycle(harness)),
      });
      expect(failed(await guarded.call("delete_profile", { profile: "Closed" }))).toMatch(/^agents_not_allowed: /);
      expect((await requestJson(harness.base, "GET", `/api/profiles/${closed.id}`)).status).toBe(200);
      expect(await trashIds()).toEqual([]);
      expect(ok(await guarded.call("delete_profile", { profile: "Open" }))).toEqual({ id: open.id, name: "Open", trashed: true });
    });

    it("deletes a stopped profile over the HTTP tool route", async () => {
      const created = await profile("Routed");
      const deleted = await requestJson(harness.base, "POST", `/api/profiles/${created.id}/tools/delete_profile`, { permanent: true });
      expect([deleted.status, deleted.body]).toEqual([200, { id: created.id, name: "Routed", trashed: false }]);
      expect((await requestJson(harness.base, "GET", `/api/profiles/${created.id}`)).status).toBe(404);
    });
  });

  describe("focus_profile (R8)", () => {
    it("makes a running profile the target of a call with no profile argument", async () => {
      const alpha = await profile("Alpha");
      const beta = await profile("Beta");
      ok(await tools.call("launch_profile", { profile: "Alpha", display: "hidden" }));
      ok(await tools.call("launch_profile", { profile: "Beta" }));
      ok(await tools.call("navigate", { url: "https://beta.example/" }));

      expect(ok(await tools.call("focus_profile", { profile: "Alpha" }))).toEqual({ id: alpha.id, display: "hidden" });
      ok(await tools.call("navigate", { url: "https://alpha.example/" }));
      const urlOf = async (id: string) => (await harness.sessions.get(id)!.automation.listTabs()).map((tab) => tab.url);
      expect(await urlOf(alpha.id)).toEqual(["https://alpha.example/"]);
      expect(await urlOf(beta.id)).toEqual(["https://beta.example/"]);
    });

    it("answers not_launched for a profile that does not run, and invalid_argument for no match", async () => {
      const created = await profile("Alpha");
      expect(failed(await tools.call("focus_profile", { profile: "Alpha" }))).toBe(
        `not_launched: profile ${created.id} is not running; launch it first`,
      );
      expect(failed(await tools.call("focus_profile", { profile: "Nobody" }))).toMatch(/^invalid_argument: /);
    });
  });

  describe("the HTTP tool route", () => {
    it("launches, focuses and stops a stopped profile by its id", async () => {
      const created = await profile("Routed");
      const toolPath = (name: string) => `/api/profiles/${created.id}/tools/${name}`;

      const refused = await requestJson<{ code: string }>(harness.base, "POST", toolPath("focus_profile"), {});
      expect([refused.status, refused.body.code]).toEqual([409, "not_launched"]);

      const launched = await requestJson(harness.base, "POST", toolPath("launch_profile"), { display: "hidden" });
      expect(launched.status).toBe(200);
      expect(launched.body).toEqual({ id: created.id, name: "Routed", display: "hidden", startPagesOpened: 0 });
      expect((await requestJson(harness.base, "POST", toolPath("focus_profile"), {})).body).toEqual({ id: created.id, display: "hidden" });

      const stopped = await requestJson(harness.base, "POST", toolPath("stop_profile"), {});
      expect(stopped.body).toEqual({ id: created.id, name: "Routed" });
      expect(harness.sessions.get(created.id)).toBeUndefined();
    });
  });

  describe("list_profiles launched (R9)", () => {
    it("lists the launched profiles by default, the stopped ones with false and both with all", async () => {
      const ads = await postJson<{ id: string }>(harness.base, "/api/tags", { name: "ads" });
      const running = await profile("Running", { tagIds: [ads.id] });
      const idle = await profile("Idle", { tagIds: [ads.id], status: "warming" });
      const other = await profile("Other");
      ok(await tools.call("launch_profile", { profile: "Running" }));

      const runningInfo = { id: running.id, name: "Running", focused: true, launched: true, engine: "fake", cdp: null, status: "New", tags: ["ads"] };
      const idleInfo = { id: idle.id, name: "Idle", focused: false, launched: false, engine: "fake", cdp: null, status: "Warming", tags: ["ads"] };
      const otherInfo = { id: other.id, name: "Other", focused: false, launched: false, engine: "fake", cdp: null, status: "New", tags: [] };
      const byName = (entries: ProfileInfo[]) => [...entries].sort((a, b) => a.name.localeCompare(b.name));

      expect(await listed({})).toEqual([runningInfo]);
      expect(await listed({ launched: true })).toEqual([runningInfo]);
      expect(byName(await listed({ launched: false }))).toEqual([idleInfo, otherInfo]);
      const all = await listed({ launched: "all" });
      expect(all[0]).toEqual(runningInfo);
      expect(byName(all)).toEqual([idleInfo, otherInfo, runningInfo]);
      expect(await listed({ launched: false, status: "Warming" })).toEqual([idleInfo]);
      expect(byName(await listed({ launched: "all", tag: "ads" }))).toEqual([idleInfo, runningInfo]);
    });

    it("answers invalid_argument for another launched value", async () => {
      for (const launched of ["yes", "true", 1, null]) {
        expect(failed(await tools.call("list_profiles", { launched }))).toBe('invalid_argument: launched must be true, false or "all"');
      }
    });
  });
});
