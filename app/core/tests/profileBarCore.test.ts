// The one-window group of one-window-in-engine spec 3.3 through a running core on the fake engine:
// the bar view, the switch, one member on the desktop, close and show, the running badge, agent
// launches and calls, an older engine, a window sync, the shell requests, the keys and an Exit.
// A wrapper around each engine client records every engine method the core sends, in order, and
// can replace an answer.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngineCallError, type EngineClient, type EngineHost } from "@antidetect/engine-host";
import { fakeBarInput, fakeDesktopPresence, fakeExiting, fakeOneWindow, fakePersonInput, fakeShowMain, fakeWindowClose } from "@antidetect/fake-engine";
import { createToolDispatcher, type ToolDispatcher } from "@antidetect/mcp";
import { ONE_WINDOW_APP_ID, type InputEvent, type KeyModifier, type ProfileBarState, type ShellRequestsResult } from "@antidetect/contracts";
import { CoreApi, profileLifecycle, profileNameReader, sessionResolver, type ProfileSummary } from "../src/index.ts";
import { createProfileBarService, type ProfileBarDeps } from "../src/profileBar/profileBarService.ts";
import { requestJson, startCoreHarness, waitFor, type CoreHarness, type CoreHarnessOptions } from "./support/coreHarness.ts";

interface EngineCall {
  dir: string;
  method: string;
  params: unknown;
}

const UI = { "x-antidetect-via": "ui" };
const WIDE = { x: 100, y: 50, width: 1200, height: 800 };
// The engine calls that change or read a window; the event loop calls are left out.
const WINDOW_METHODS = new Set(["getWindowBounds", "setWindowBounds", "setDesktopPresence", "activateWindow", "setOneWindow"]);

describe("one-window group", () => {
  let dir: string;
  let harness: CoreHarness | undefined;
  let calls: EngineCall[];
  // An answer replaces the engine's answer. It gets the engine client to pass a call on.
  let answers: Map<string, (params: unknown, engine: EngineClient) => unknown>;
  let logs: string[];

  function recordingHost(host: EngineHost): EngineHost {
    return {
      launch: async (options) => {
        const engine = await host.launch(options);
        const client: EngineClient = {
          call: async (method, params) => {
            calls.push({ dir: options.userDataDir, method, params });
            const answer = answers.get(method);
            return (answer ? answer(params, engine.client) : engine.client.call(method, params)) as never;
          },
          close: () => engine.client.close(),
        };
        return { ...engine, client };
      },
    };
  }

  async function start(
    options: Pick<CoreHarnessOptions, "engineArgs"> & { env?: NodeJS.ProcessEnv } & Pick<ProfileBarDeps, "appIdFor"> = {},
  ): Promise<CoreHarness> {
    harness = await startCoreHarness(dir, undefined, {
      wrapEngineHost: recordingHost,
      ...(options.engineArgs ? { engineArgs: options.engineArgs } : {}),
      profileBar: {
        env: options.env ?? {},
        log: (line) => void logs.push(line),
        keyWaitMs: 2000,
        ...(options.appIdFor ? { appIdFor: options.appIdFor } : {}),
      },
    });
    return harness;
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-profile-bar-"));
    calls = [];
    answers = new Map();
    logs = [];
    harness = undefined;
  });

  afterEach(async () => {
    await harness?.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  function core(): CoreHarness {
    if (!harness) throw new Error("the test started no core");
    return harness;
  }

  async function profile(name: string): Promise<string> {
    const reply = await requestJson<ProfileSummary>(core().base, "POST", "/api/profiles", { name, deviceProfileId: "dev-desktop" });
    expect(reply.status).toBe(200);
    return reply.body.id;
  }

  async function post<T = Record<string, unknown>>(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: T }> {
    const response = await fetch(`${core().base}${path}`, {
      method: "POST",
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: (text === "" ? {} : JSON.parse(text)) as T };
  }

  const dirs = new Map<string, string>();

  async function dirOf(id: string): Promise<string> {
    if (!dirs.has(id)) dirs.set(id, (await core().profiles.get(id))!.userDataDir);
    return dirs.get(id)!;
  }

  async function methodsOf(id: string, method: string): Promise<EngineCall[]> {
    const folder = await dirOf(id);
    return calls.filter((call) => call.dir === folder && call.method === method);
  }

  // The window calls of the given profiles in send order, as [profile, method, params].
  async function windowCalls(ids: string[], from = 0): Promise<[string, string, unknown][]> {
    const byDir = new Map<string, string>();
    for (const id of ids) byDir.set(await dirOf(id), id);
    return calls
      .slice(from)
      .filter((call) => WINDOW_METHODS.has(call.method) && byDir.has(call.dir))
      .map((call) => [byDir.get(call.dir)!, call.method, call.params]);
  }

  async function launch(id: string, body: Record<string, unknown> = {}, headers: Record<string, string> = UI): Promise<void> {
    const reply = await post(`/api/profiles/${id}/launch`, body, headers);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  }

  async function bar(): Promise<ProfileBarState> {
    return (await requestJson<ProfileBarState>(core().base, "GET", "/api/profile-bar")).body;
  }

  async function setMode(windowMode: string): Promise<void> {
    const reply = await requestJson(core().base, "PATCH", "/api/settings", { windowMode });
    expect(reply.status).toBe(200);
  }

  async function socket(id: string): Promise<string> {
    return core().socketOf(id);
  }

  async function onDesktop(id: string): Promise<boolean> {
    return (await fakeDesktopPresence(await socket(id))).onDesktop;
  }

  // The running profiles on the desktop.
  async function shownOf(ids: string[]): Promise<string[]> {
    const shown: string[] = [];
    for (const id of ids) if (core().sessions.get(id) && (await onDesktop(id))) shown.push(id);
    return shown;
  }

  // The group work runs after the hook or the route that started it: wait until no window call
  // came for 250 ms.
  async function quiet(): Promise<void> {
    let seen = -1;
    let since = Date.now();
    await waitFor(
      () => {
        const count = calls.filter((call) => WINDOW_METHODS.has(call.method) || call.method === "setProfileBarKeys").length;
        if (count !== seen) {
          seen = count;
          since = Date.now();
        }
        return Date.now() - since >= 250;
      },
      "a quiet group",
    );
  }

  // A launch of the person joined once its event loop reads.
  async function joined(id: string): Promise<void> {
    await waitFor(async () => (await methodsOf(id, "readProfileBarKeys")).length > 0, `the join of ${id}`);
    await quiet();
  }

  async function personLaunch(id: string): Promise<void> {
    await launch(id);
    await joined(id);
  }

  function agentTools(): ToolDispatcher {
    const names = profileNameReader(core().db);
    const api = new CoreApi(core().context);
    return createToolDispatcher(
      sessionResolver({ sessions: core().sessions, profileNames: names, engine: "fake", queryProfiles: (query) => api.listProfiles(query) }),
      { profiles: profileLifecycle({ profileNames: names, api: () => api, sessions: core().sessions, agentDisplay: () => "auto" }) },
    );
  }

  // Every listTabs answers two normal windows of one tab each.
  function twoWindows(): void {
    const tab = (id: string, windowId: string) => ({ id, url: "about:blank", title: "", windowId, active: true, default: id === "t1" });
    answers.set("listTabs", () => ({ tabs: [tab("t1", "w1"), tab("t2", "w2")] }));
  }

  // The status of the profile's row in the home table.
  async function tileStatus(id: string): Promise<string | undefined> {
    return (await requestJson<ProfileSummary[]>(core().base, "GET", "/api/profiles")).body.find((row) => row.id === id)?.tileStatus;
  }

  async function personKeys(id: string, key: string, modifiers: KeyModifier[] = ["Control", "Alt"]): Promise<void> {
    const { tabs } = await core().sessions.get(id)!.controller.call("listTabs", {});
    const tab = tabs.find((entry) => entry.default)!.id;
    const event = (type: "down" | "up") => ({ kind: "key" as const, at: Date.now(), tab, type, key, code: key, modifiers, text: "" });
    await fakePersonInput(await socket(id), [event("down"), event("up")]);
  }

  it("Default: windowMode separate, a launch gets no setOneWindow, and the removed routes are gone", async () => {
    await start();
    const id = await profile("Default");
    await launch(id);
    expect(await bar()).toEqual({
      mode: "separate",
      dock: "bottom",
      hidden: false,
      open: false,
      tabs: [],
      activeId: null,
      hiddenIds: [],
      syncIds: [],
      needsEngine: [],
      notices: [],
    });
    for (const method of ["setOneWindow", "setDesktopPresence", "activateWindow", "setProfileBarKeys"]) expect(await methodsOf(id, method)).toEqual([]);
    expect((await fakeDesktopPresence(await socket(id))).startedOn).toBe(true);
    for (const path of ["/api/profile-bar/window", "/api/profile-bar/frame"]) {
      expect((await requestJson(core().base, "GET", path)).status).toBe(404);
    }
    expect((await post("/api/profile-bar/frame", { action: "show" })).status).toBe(404);
    expect((await post("/api/profile-bar/show")).body).toMatchObject({ code: "not_one_window" });
    expect((await requestJson(core().base, "PATCH", "/api/settings", { windowMode: "tabs" })).body).toMatchObject({ code: "invalid_setting" });
  });

  it("Bar view and Core restart: each member gets setOneWindow, a dock change resends it, one member stays on the desktop", async () => {
    await start();
    const first = await profile("First");
    const second = await profile("Second");
    await launch(first);
    await launch(second);
    await requestJson(core().base, "POST", `/api/profiles/${first}/focus`);
    expect(await shownOf([first, second])).toEqual([first, second]);

    await setMode("one-window");
    await quiet();
    expect(await bar()).toMatchObject({ mode: "one-window", open: true, hidden: false, tabs: [{ id: first }, { id: second }], activeId: first });
    const port = new URL(core().base).port;
    for (const id of [first, second]) {
      const record = await fakeOneWindow(await socket(id));
      expect(record).toMatchObject({ enabled: true, barUrl: `http://127.0.0.1:${port}/profile-bar?host=${id}`, dock: "bottom", appId: ONE_WINDOW_APP_ID });
    }
    // The person used first last, so it stays; second goes off the desktop (D16).
    expect(await shownOf([first, second])).toEqual([first]);

    expect((await requestJson(core().base, "PATCH", "/api/settings", { profileBarDock: "left" })).status).toBe(200);
    await quiet();
    for (const id of [first, second]) {
      expect((await fakeOneWindow(await socket(id))).calls.at(-1)).toMatchObject({ enabled: true, dock: "left" });
    }
    expect(await shownOf([first, second])).toEqual([first]);

    await setMode("separate");
    await quiet();
    expect(await bar()).toMatchObject({ mode: "separate", open: false, tabs: [], activeId: null });
    for (const id of [first, second]) {
      expect((await fakeOneWindow(await socket(id))).enabled).toBe(false);
      expect((await methodsOf(id, "setProfileBarKeys")).at(-1)?.params).toEqual({ enabled: false });
    }
    const leave = await windowCalls([second]);
    expect(leave.slice(-2)).toEqual([
      [second, "setOneWindow", { enabled: false }],
      [second, "setDesktopPresence", { onDesktop: true }],
    ]);
    expect(await shownOf([first, second])).toEqual([first, second]);
  });

  it("Taskbar icon: the app id follows the group, and each member gets the new one", async () => {
    await start({ appIdFor: async (ids) => (ids.length === 1 ? `own-${ids[0]}` : `group-${ids.length}`) });
    await setMode("one-window");
    const ids = [await profile("First"), await profile("Second"), await profile("Third")];
    for (const id of ids) await personLaunch(id);
    await quiet();
    for (const id of ids) expect((await fakeOneWindow(await socket(id))).appId).toBe("group-3");

    expect((await post(`/api/profiles/${ids[2]}/stop`, undefined, UI)).status).toBe(200);
    await quiet();
    for (const id of ids.slice(0, 2)) expect((await fakeOneWindow(await socket(id))).appId).toBe("group-2");

    expect((await post(`/api/profiles/${ids[1]}/stop`, undefined, UI)).status).toBe(200);
    await quiet();
    expect(await fakeOneWindow(await socket(ids[0]!))).toMatchObject({ enabled: true, appId: `own-${ids[0]}` });
  });

  it("Core restart: a new profile bar service with two members on the desktop keeps the focused one", async () => {
    await start();
    await setMode("one-window");
    const first = await profile("First");
    const second = await profile("Second");
    await personLaunch(first);
    await personLaunch(second);
    await core().sessions.get(first)!.controller.call("setDesktopPresence", { onDesktop: true });
    expect(await shownOf([first, second])).toEqual([first, second]);

    const settings = core().context.settings;
    const again = createProfileBarService({
      sessions: core().sessions,
      mode: () => settings.windowMode(),
      dock: () => settings.profileBarDock(),
      relaunch: async () => undefined,
      inSync: () => false,
      corePort: () => core().context.listenPort?.get() ?? null,
      env: {},
      log: (line) => void logs.push(line),
      keyWaitMs: 2000,
    });
    await waitFor(async () => (await shownOf([first, second])).length === 1, "one member on the desktop");
    expect(again.state()).toMatchObject({ tabs: [{ id: first }, { id: second }], activeId: second, hidden: false });
    expect(await shownOf([first, second])).toEqual([second]);
  });

  it("Switch: the core reads the old window, places the new one, shows it, activates it, then takes the old one off", async () => {
    await start();
    await setMode("one-window");
    const first = await profile("First");
    const second = await profile("Second");
    await personLaunch(first);
    expect((await fakeDesktopPresence(await socket(first))).startedOn).toBe(true);
    await core().sessions.get(first)!.controller.call("setWindowBounds", { bounds: WIDE, state: "maximized" });

    const before = calls.length;
    await personLaunch(second);
    expect((await fakeDesktopPresence(await socket(second))).startedOn).toBe(false);
    expect(await windowCalls([first, second], before)).toEqual([
      [second, "setOneWindow", expect.objectContaining({ enabled: true })],
      [first, "getWindowBounds", {}],
      [second, "setWindowBounds", { bounds: WIDE, state: "maximized" }],
      [second, "setDesktopPresence", { onDesktop: true }],
      [second, "activateWindow", {}],
      [first, "setDesktopPresence", { onDesktop: false }],
    ]);
    expect(await bar()).toMatchObject({ activeId: second, tabs: [{ id: first }, { id: second }] });

    const back = calls.length;
    const switched = await post<ProfileBarState>("/api/profile-bar/switch", { id: first });
    expect(switched.body.activeId).toBe(first);
    expect(await windowCalls([first, second], back)).toEqual([
      [second, "getWindowBounds", {}],
      [first, "setWindowBounds", { bounds: WIDE, state: "maximized" }],
      [first, "setDesktopPresence", { onDesktop: true }],
      [first, "activateWindow", {}],
      [second, "setDesktopPresence", { onDesktop: false }],
    ]);
    expect((await post<ProfileBarState>("/api/profile-bar/step", { direction: "next" })).body.activeId).toBe(second);
    expect((await post<ProfileBarState>("/api/profile-bar/step", { direction: "previous" })).body.activeId).toBe(first);
    expect(await shownOf([first, second])).toEqual([first]);
    expect(await post("/api/profile-bar/switch", { id: "no-such-profile" })).toMatchObject({ status: 404, body: { code: "no_such_tab" } });
    expect(await post("/api/profile-bar/step", { direction: "up" })).toMatchObject({ status: 422, body: { code: "invalid_direction" } });
  });

  it("One on the desktop: after a random sequence of launches, switches, stops, closes and shows, at most one member is on it", async () => {
    await start();
    await setMode("one-window");
    const ids = [await profile("A"), await profile("B"), await profile("C")];
    const tools = agentTools();
    let seed = 20261217;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const pick = <T,>(list: T[]): T => list[Math.floor(random() * list.length)]!;
    const steps: string[] = [];
    for (let step = 0; step < 16; step += 1) {
      const running = ids.filter((id) => core().sessions.get(id));
      const idle = ids.filter((id) => !core().sessions.get(id));
      const choices: (() => Promise<unknown>)[] = [];
      if (idle.length > 0) {
        const id = pick(idle);
        choices.push(() => (steps.push(`launch ${id}`), launch(id)));
        choices.push(() => (steps.push(`agent launch ${id}`), tools.call("launch_profile", { profile: id, display: "visible" })));
      }
      if (running.length > 0) {
        const id = pick(running);
        choices.push(() => (steps.push(`switch ${id}`), post("/api/profile-bar/switch", { id })));
        choices.push(() => (steps.push(`raise ${id}`), post(`/api/profiles/${id}/raise`)));
        choices.push(() => (steps.push(`stop ${id}`), post(`/api/profiles/${id}/stop`, undefined, UI)));
        choices.push(async () => (steps.push(`close in ${id}`), fakeWindowClose(await socket(id))));
      }
      choices.push(() => (steps.push("show"), post("/api/profile-bar/show")));
      await pick(choices)();
      await quiet();
      const shown = await shownOf(ids);
      const state = await bar();
      expect(shown.length, steps.join(", ")).toBeLessThanOrEqual(1);
      if (shown.length === 1) expect(state.activeId, steps.join(", ")).toBe(shown[0]);
      if (state.hidden) expect(shown, steps.join(", ")).toEqual([]);
    }
  }, 60_000);

  it("Close: a close of the only window shows the tab to its left at that window's place, then stops the profile", async () => {
    await start();
    await setMode("one-window");
    const first = await profile("First");
    const second = await profile("Second");
    await personLaunch(first);
    await personLaunch(second);
    await core().sessions.get(second)!.controller.call("setWindowBounds", { bounds: WIDE, state: "maximized" });
    const secondSocket = await socket(second);
    const runningAtPlace: boolean[] = [];
    answers.set("setWindowBounds", async (params, engine) => {
      runningAtPlace.push(await fakeDesktopPresence(secondSocket).then(() => true, () => false));
      return engine.call("setWindowBounds", params as never);
    });

    const before = calls.length;
    await fakeWindowClose(secondSocket);
    await waitFor(() => core().sessions.get(second) === undefined, "the stop of the closed profile");
    await quiet();
    expect((await windowCalls([first, second], before)).slice(0, 4)).toEqual([
      [second, "getWindowBounds", {}],
      [first, "setWindowBounds", { bounds: WIDE, state: "maximized" }],
      [first, "setDesktopPresence", { onDesktop: true }],
      [first, "activateWindow", {}],
    ]);
    expect(runningAtPlace).toEqual([true]);
    expect(await bar()).toMatchObject({ hidden: false, activeId: first, tabs: [{ id: first, state: "running" }] });
    expect(await shownOf([first])).toEqual([first]);
    expect(await tileStatus(second)).toBe("idle");
  });

  it("Close: a close that the engine marks as the last window stops the profile while a popup is listed", async () => {
    await start();
    await setMode("one-window");
    const only = await profile("Only");
    await personLaunch(only);
    twoWindows();

    await fakeWindowClose(await socket(only));
    await waitFor(() => core().sessions.get(only) === undefined, "the stop of the only profile");
    await quiet();
    expect(await bar()).toMatchObject({ open: false, tabs: [] });
  });

  it("Close: a close of the only profile's window stops it, and the group has no tab", async () => {
    await start();
    await setMode("one-window");
    const only = await profile("Only");
    await personLaunch(only);

    await fakeWindowClose(await socket(only));
    await waitFor(() => core().sessions.get(only) === undefined, "the stop of the only profile");
    await quiet();
    expect(await bar()).toMatchObject({ open: false, tabs: [], activeId: null });
    expect(await tileStatus(only)).toBe("idle");
  });

  it("Close: an older engine with two normal windows: a close takes every member off and stops none, and Show profiles brings the active one back", async () => {
    await start();
    await setMode("one-window");
    const first = await profile("First");
    const second = await profile("Second");
    await personLaunch(first);
    await personLaunch(second);
    expect(await shownOf([first, second])).toEqual([second]);
    twoWindows();

    await fakeWindowClose(await socket(second), undefined, { olderEngine: true });
    await waitFor(async () => (await bar()).hidden, "the hidden group");
    await quiet();
    expect(await shownOf([first, second])).toEqual([]);
    expect(core().sessions.get(first)).toBeDefined();
    expect(core().sessions.get(second)).toBeDefined();
    expect((await bar()).tabs.map((tab) => tab.state)).toEqual(["running", "running"]);

    const activations = (await methodsOf(second, "activateWindow")).length;
    const shown = await post<ProfileBarState>("/api/profile-bar/show");
    expect(shown.body).toMatchObject({ hidden: false, activeId: second });
    expect(await shownOf([first, second])).toEqual([second]);
    expect(await methodsOf(second, "activateWindow")).toHaveLength(activations + 1);
  });

  it("Close: an older engine whose window count fails: the core logs it, takes every member off and stops none", async () => {
    await start();
    await setMode("one-window");
    const first = await profile("First");
    const second = await profile("Second");
    await personLaunch(first);
    await personLaunch(second);
    answers.set("listTabs", () => Promise.reject(new EngineCallError("timeout", "the tab list broke")));

    await fakeWindowClose(await socket(second), undefined, { olderEngine: true });
    await waitFor(async () => (await bar()).hidden, "the hidden group");
    await quiet();
    expect(await shownOf([first, second])).toEqual([]);
    expect(core().sessions.get(second)).toBeDefined();
    expect(logs.some((line) => line.includes(`listing the windows of profile ${second}`) && line.includes("the tab list broke"))).toBe(true);
  });

  it("Running badge: a raise of a member switches to it and shows a hidden group", async () => {
    await start();
    await setMode("one-window");
    const first = await profile("First");
    const second = await profile("Second");
    await personLaunch(first);
    await personLaunch(second);
    twoWindows();
    await fakeWindowClose(await socket(second), undefined, { olderEngine: true });
    await waitFor(async () => (await bar()).hidden, "the hidden group");
    await quiet();

    expect(await post(`/api/profiles/${first}/raise`)).toMatchObject({ status: 200, body: { id: first, raised: true } });
    expect(await bar()).toMatchObject({ hidden: false, activeId: first });
    expect(await shownOf([first, second])).toEqual([first]);
  });

  it("raises a running window in separate windows, reports a refusal, and posts no bar notice", async () => {
    await start();
    const id = await profile("Raised");
    const raise = (target: string) => post(`/api/profiles/${target}/raise`);
    expect(await raise(id)).toMatchObject({ status: 409, body: { code: "not_launched" } });
    await launch(id);
    expect(await raise(id)).toMatchObject({ status: 200, body: { id, raised: true } });
    expect(await methodsOf(id, "activateWindow")).toHaveLength(1);
    answers.set("activateWindow", () => ({ activated: false }));
    expect(await raise(id)).toMatchObject({ status: 200, body: { id, raised: false } });
    expect((await bar()).notices).toEqual([]);

    const hidden = await profile("Hidden");
    await launch(hidden, { display: "hidden" });
    expect(await raise(hidden)).toMatchObject({ status: 409, body: { code: "hidden_display" } });
    expect((await raise("no-such-profile")).status).toBe(404);
  });

  it("Agent launch and Agent call: a visible agent launch starts off the desktop behind, and no agent call shows a window", async () => {
    await start();
    await setMode("one-window");
    const person = await profile("Person");
    const agent = await profile("Agent");
    const restarted = await profile("Restarted");
    await personLaunch(person);
    const before = calls.length;

    const tools = agentTools();
    expect((await tools.call("launch_profile", { profile: agent, display: "visible" })).isError).toBeFalsy();
    await joined(agent);
    expect((await fakeDesktopPresence(await socket(agent))).startedOn).toBe(false);
    expect(await bar()).toMatchObject({ tabs: [{ id: person }, { id: agent, state: "running" }], activeId: person });
    expect(await shownOf([person, agent])).toEqual([person]);

    for (const [name, args] of [
      ["snapshot", { profile: agent }],
      ["focus_profile", { profile: agent }],
      ["show_profile", { profile: agent }],
      ["list_tabs", { profile: agent }],
    ] as const) {
      expect((await tools.call(name, args)).isError, name).toBeFalsy();
    }
    // A hidden launch on the private screen comes back by a restart, as a tab behind.
    await launch(restarted, { display: "hidden" }, {});
    expect((await tools.call("show_profile", { profile: restarted })).structuredContent).toMatchObject({ display: "visible", restarted: true });
    await joined(restarted);
    expect((await fakeDesktopPresence(await socket(restarted))).startedOn).toBe(false);
    expect((await bar()).activeId).toBe(person);
    expect(await shownOf([person, agent, restarted])).toEqual([person]);

    const sent = await windowCalls([person, agent, restarted], before);
    expect(sent.filter(([, method, params]) => method === "setDesktopPresence" && (params as { onDesktop: boolean }).onDesktop)).toEqual([]);
    expect(sent.filter(([, method]) => method === "activateWindow")).toEqual([]);
  });

  it("Hide: hide_profile removes the tab, and a hide of the shown member shows the tab to its left", async () => {
    await start();
    await setMode("one-window");
    const first = await profile("First");
    const second = await profile("Second");
    await personLaunch(first);
    await personLaunch(second);
    expect((await post(`/api/profiles/${second}/hide`)).status).toBe(200);
    await quiet();
    expect(await bar()).toMatchObject({ tabs: [{ id: first }], activeId: first, hiddenIds: [second] });
    expect(await shownOf([first, second])).toEqual([first]);
    expect((await fakeOneWindow(await socket(second))).enabled).toBe(false);

    // A person's show of a hidden profile makes it the shown member again.
    expect((await post<{ restarted: boolean }>(`/api/profiles/${second}/show`, undefined, UI)).body.restarted).toBe(false);
    await quiet();
    expect(await bar()).toMatchObject({ activeId: second, hiddenIds: [] });
    expect(await shownOf([first, second])).toEqual([second]);
  });

  it("Hidden: a hidden launch gets no tab, no setOneWindow and no keys, and shows in hiddenIds", async () => {
    await start();
    await setMode("one-window");
    const hidden = await profile("Hidden");
    await launch(hidden, { display: "hidden" }, {});
    expect(await bar()).toMatchObject({ open: false, tabs: [], activeId: null, hiddenIds: [hidden] });
    for (const method of ["setOneWindow", "setDesktopPresence", "activateWindow", "setProfileBarKeys"]) expect(await methodsOf(hidden, method)).toEqual([]);
  });

  it("Older engine: an unknown_method answer of setOneWindow keeps the profile a separate window in needsEngine", async () => {
    await start({ engineArgs: ["--fake-engine-no-one-window"] });
    await setMode("one-window");
    const old = await profile("Old");
    await launch(old);
    await waitFor(async () => (await bar()).needsEngine.length === 1, "the needsEngine list");
    await quiet();
    expect(await bar()).toMatchObject({ tabs: [], activeId: null, needsEngine: [old] });
    expect(await onDesktop(old)).toBe(true);
    expect(logs.some((line) => line.includes("has no setOneWindow"))).toBe(true);
  });

  it("Window sync: a sync takes its profiles out of the group into syncIds, and its end brings them back behind", async () => {
    await start();
    await setMode("one-window");
    const leader = await profile("Leader");
    const follower = await profile("Follower");
    const other = await profile("Other");
    for (const id of [other, leader, follower]) await personLaunch(id);
    expect(await shownOf([other, leader, follower])).toEqual([follower]);
    await core().sessions.get(leader)!.controller.call("navigate", { url: "https://site.test/" });

    const sync = await post("/api/sync", { leaderId: leader, followerIds: [follower], jitter: { minMs: 0, maxMs: 10 } });
    expect(sync.status, JSON.stringify(sync.body)).toBe(200);
    await quiet();
    expect(await bar()).toMatchObject({ tabs: [{ id: other }], syncIds: [leader, follower] });
    for (const id of [leader, follower]) expect((await fakeOneWindow(await socket(id))).enabled).toBe(false);
    expect((await shownOf([leader, follower])).sort()).toEqual([leader, follower].sort());

    expect((await post("/api/sync/stop")).status).toBe(200);
    await quiet();
    expect(await bar()).toMatchObject({ tabs: [{ id: other }, { id: leader }, { id: follower }], syncIds: [] });
    expect((await shownOf([other, leader, follower])).length).toBe(1);
    for (const id of [leader, follower]) expect((await fakeOneWindow(await socket(id))).enabled).toBe(true);
  });

  it("showMain: the bar page's request for the home screen reaches the shell poll once, with its token", async () => {
    await start();
    await setMode("one-window");
    const first = await profile("First");
    await personLaunch(first);
    const poll = (query: string) => requestJson<ShellRequestsResult>(core().base, "GET", `/api/shell/requests${query}`);
    const waiting = poll("?waitMs=5000");
    await fakeShowMain(await socket(first), "home-token");
    expect((await waiting).body).toEqual({ request: { kind: "showMain", token: "home-token" } });
    expect((await poll("?waitMs=50")).body).toEqual({ request: null });
    for (const query of ["?waitMs=25001", "?waitMs=-1", "?waitMs=soon"]) {
      expect(await poll(query)).toMatchObject({ status: 422, body: { code: "invalid_wait" } });
    }
  });

  it("Shortcut: in one-window the engine key event switches; in separate the page gets the key", async () => {
    await start();
    await setMode("one-window");
    const first = await profile("First");
    const second = await profile("Second");
    await personLaunch(first);
    await personLaunch(second);

    await personKeys(second, "1");
    await waitFor(async () => (await bar()).activeId === first, "the switch to tab 1");
    await quiet();
    expect(await shownOf([first, second])).toEqual([first]);
    await personKeys(first, "PageDown");
    await waitFor(async () => (await bar()).activeId === second, "the next tab");
    await personKeys(second, "9");
    await personKeys(second, "PageUp");
    await waitFor(async () => (await bar()).activeId === first, "the previous tab");

    await setMode("separate");
    await waitFor(async () => JSON.stringify((await methodsOf(first, "setProfileBarKeys")).at(-1)?.params) === '{"enabled":false}', "the keys off");
    await quiet();
    const controller = core().sessions.get(first)!.controller;
    await controller.call("startInputCapture", {});
    await personKeys(first, "2");
    const read = await controller.call("readInputEvents", { since: 0 });
    expect(read.events.filter((event: InputEvent) => event.kind === "key").map((event) => [event.type, event.key])).toEqual([
      ["down", "2"],
      ["up", "2"],
    ]);
  });

  it("Exit: the tab stays stopped, the tab to its left shows at the exit place, and a switch relaunches the stopped tab", async () => {
    await start();
    await setMode("one-window");
    const first = await profile("First");
    const second = await profile("Second");
    await personLaunch(first);
    await personLaunch(second);

    const before = calls.length;
    await fakeExiting(await socket(second), WIDE, "fullscreen");
    await waitFor(async () => (await bar()).tabs[1]?.state === "stopped", "the stopped tab");
    await quiet();
    expect(await bar()).toMatchObject({ activeId: first, hidden: false });
    expect(await windowCalls([first], before)).toEqual([
      [first, "setWindowBounds", { bounds: WIDE, state: "fullscreen" }],
      [first, "setDesktopPresence", { onDesktop: true }],
      [first, "activateWindow", {}],
    ]);
    expect(await shownOf([first])).toEqual([first]);
    expect(await requestJson(core().base, "DELETE", `/api/profile-bar/tabs/${first}`)).toMatchObject({ status: 409, body: { code: "tab_running" } });

    const relaunched = await post<ProfileBarState>("/api/profile-bar/switch", { id: second });
    expect(relaunched.body.tabs).toEqual([{ id: first, state: "running" }, { id: second, state: "running" }]);
    await joined(second);
    expect(await shownOf([first, second])).toEqual([second]);
    expect((await bar()).activeId).toBe(second);
  });

  it("Stop: a person's stop of the shown member shows the tab to its left first; an agent's stop shows none", async () => {
    await start();
    await setMode("one-window");
    const [a, b, c] = [await profile("A"), await profile("B"), await profile("C")];
    for (const id of [a, b, c]) await personLaunch(id);
    await post("/api/profile-bar/switch", { id: b });
    await quiet();

    expect((await post(`/api/profiles/${b}/stop`, undefined, UI)).status).toBe(200);
    await quiet();
    expect(await bar()).toMatchObject({ activeId: a, tabs: [{ id: a }, { id: c }] });
    expect(await shownOf([a, c])).toEqual([a]);

    await post("/api/profile-bar/switch", { id: c });
    await quiet();
    const before = calls.length;
    expect((await post(`/api/profiles/${c}/stop`)).status).toBe(200);
    await quiet();
    expect(await bar()).toMatchObject({ activeId: a, hidden: true, tabs: [{ id: a }] });
    expect(await shownOf([a])).toEqual([]);
    expect((await windowCalls([a], before)).filter(([, method]) => method === "setDesktopPresence" || method === "activateWindow")).toEqual([]);

    const removed = await profile("Removed");
    await personLaunch(removed);
    await core().sessions.get(removed)!.close();
    await waitFor(async () => (await bar()).tabs.at(-1)?.state === "stopped", "the stopped tab");
    expect((await requestJson<ProfileBarState>(core().base, "DELETE", `/api/profile-bar/tabs/${removed}`)).body.tabs).toEqual([{ id: a, state: "running" }]);
    expect(await requestJson(core().base, "DELETE", `/api/profile-bar/tabs/${removed}`)).toMatchObject({ status: 404, body: { code: "no_such_tab" } });
  });

  it("Move route: a tab moves to the index, past the end to the end, with no switch and no window call", async () => {
    await start();
    await setMode("one-window");
    const [a, b, c] = [await profile("A"), await profile("B"), await profile("C")];
    for (const id of [a, b, c]) await personLaunch(id);
    const move = (id: string, body: unknown) => post<ProfileBarState>(`/api/profile-bar/tabs/${id}/move`, body);
    const order = (state: ProfileBarState) => state.tabs.map((tab) => tab.id);

    const before = calls.length;
    const moved = await move(c, { index: 0 });
    expect(moved.status).toBe(200);
    expect(order(moved.body)).toEqual([c, a, b]);
    expect(moved.body.activeId).toBe(c);
    expect(order((await move(c, { index: 99 })).body)).toEqual([a, b, c]);
    expect(order((await move(a, { index: 1 })).body)).toEqual([b, a, c]);
    await quiet();
    expect(await windowCalls([a, b, c], before)).toEqual([]);
    expect(await shownOf([a, b, c])).toEqual([c]);

    expect(await move("no-such-profile", { index: 0 })).toMatchObject({ status: 404, body: { code: "no_such_tab" } });
    for (const body of [{ index: -1 }, { index: 1.5 }, { index: "1" }, {}, undefined]) {
      expect(await move(a, body), JSON.stringify(body)).toMatchObject({ status: 422, body: { code: "invalid_index" } });
    }
    expect(order(await bar())).toEqual([b, a, c]);
  });

  it("Order after a move: Ctrl+Alt+n, next and previous follow it, and a relaunched stopped tab keeps its place", async () => {
    await start();
    await setMode("one-window");
    const [a, b, c] = [await profile("A"), await profile("B"), await profile("C")];
    for (const id of [a, b, c]) await personLaunch(id);
    expect((await post(`/api/profile-bar/tabs/${a}/move`, { index: 2 })).status).toBe(200);
    expect((await bar()).tabs.map((tab) => tab.id)).toEqual([b, c, a]);

    await personKeys(c, "1");
    await waitFor(async () => (await bar()).activeId === b, "the switch to the new first tab");
    await quiet();
    await personKeys(b, "PageDown");
    await waitFor(async () => (await bar()).activeId === c, "the next tab");
    await quiet();
    await personKeys(c, "PageDown");
    await waitFor(async () => (await bar()).activeId === a, "the next tab after it");
    await quiet();
    await personKeys(a, "PageUp");
    await waitFor(async () => (await bar()).activeId === c, "the previous tab");
    await quiet();

    await fakeExiting(await socket(c), WIDE, "normal");
    await waitFor(async () => (await bar()).tabs[1]?.state === "stopped", "the stopped tab");
    await quiet();
    const relaunched = await post<ProfileBarState>("/api/profile-bar/switch", { id: c });
    expect(relaunched.body.tabs.map((tab) => tab.id)).toEqual([b, c, a]);
    await joined(c);
    expect((await bar()).tabs).toEqual([
      { id: b, state: "running" },
      { id: c, state: "running" },
      { id: a, state: "running" },
    ]);
  }, 20_000);

  it("raises each notice once per core run, and a dismiss removes it for good", async () => {
    await start();
    answers.set("setWindowBounds", (params) => ({ bounds: (params as { bounds: unknown }).bounds, positioned: false }));
    answers.set("activateWindow", () => ({ activated: false }));
    await setMode("one-window");
    const first = await profile("First");
    const second = await profile("Second");
    await personLaunch(first);
    await personLaunch(second);
    expect((await bar()).notices).toEqual(["placement_unsupported", "activation_failed"]);
    const dismissed = await post<ProfileBarState>("/api/profile-bar/notices/placement_unsupported/dismiss");
    expect(dismissed.body.notices).toEqual(["activation_failed"]);
    await post("/api/profile-bar/switch", { id: first });
    expect((await bar()).notices).toEqual(["activation_failed"]);
    expect(await post("/api/profile-bar/notices/nothing/dismiss")).toMatchObject({ status: 404 });
  });

  it("takes an unknown_method answer of activateWindow as a failed activation", async () => {
    await start();
    answers.set("activateWindow", () => Promise.reject(new EngineCallError("unknown_method", "unknown method activateWindow")));
    await setMode("one-window");
    const first = await profile("First");
    const second = await profile("Second");
    await personLaunch(first);
    await personLaunch(second);
    expect((await bar()).notices).toEqual(["activation_failed"]);
  });

  describe("activation token", () => {
    async function postToken(token: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
      return requestJson(core().base, "POST", "/api/profile-bar/activation-token", { token });
    }

    async function activations(id: string): Promise<unknown[]> {
      return (await methodsOf(id, "activateWindow")).map((call) => call.params);
    }

    async function twoTabs(): Promise<[string, string]> {
      await setMode("one-window");
      const first = await profile("First");
      const second = await profile("Second");
      await personLaunch(first);
      await personLaunch(second);
      return [first, second];
    }

    it("keeps a token of 1 to 256 characters and refuses any other body with invalid_token", async () => {
      await start();
      expect(await postToken("t".repeat(256))).toEqual({ status: 204, body: {} });
      for (const token of ["", "t".repeat(257), 7, null, undefined]) {
        expect(await postToken(token)).toMatchObject({ status: 422, body: { code: "invalid_token" } });
      }
      expect((await fetch(`${core().base}/api/profile-bar/activation-token`, { method: "POST" })).status).toBe(422);
    });

    it("passes the token of a press in the bar view once to the activateWindow of the next switch", async () => {
      await start();
      const [first, second] = await twoTabs();
      await fakeBarInput(await socket(second), "bar-token");
      await waitFor(async () => (await methodsOf(second, "readProfileBarKeys")).length > 1, "the bar event");
      await new Promise((resolve) => setTimeout(resolve, 100));
      await post("/api/profile-bar/switch", { id: first });
      expect((await activations(first)).at(-1)).toEqual({ token: "bar-token" });
      await post("/api/profile-bar/switch", { id: second });
      expect((await activations(second)).at(-1)).toEqual({});
    });

    it("passes the shell token to a raise and the token of a key event to its switch", async () => {
      await start();
      const [first, second] = await twoTabs();
      expect(await postToken("badge-token")).toMatchObject({ status: 204 });
      await post(`/api/profiles/${first}/raise`);
      expect((await activations(first)).at(-1)).toEqual({ token: "badge-token" });

      let sent = false;
      answers.set("readProfileBarKeys", async () => {
        if (!sent) {
          sent = true;
          return { events: [{ seq: 1, at: Date.now(), action: "index", index: 2, activationToken: "key-token" }], cursor: 1 };
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
        return { events: [], cursor: 1 };
      });
      await waitFor(async () => (await activations(second)).some((params) => JSON.stringify(params) === '{"token":"key-token"}'), "the key token");
      expect((await bar()).activeId).toBe(second);
    });

    it("on a Wayland desktop a bar switch waits up to 300 ms for the token, elsewhere it does not wait", async () => {
      await start({ env: { WAYLAND_DISPLAY: "wayland-test" } });
      const [first, second] = await twoTabs();
      const switching = post("/api/profile-bar/switch", { id: first });
      await new Promise((resolve) => setTimeout(resolve, 100));
      await postToken("late-token");
      expect((await switching).status).toBe(200);
      expect((await activations(first)).at(-1)).toEqual({ token: "late-token" });

      const started = Date.now();
      await post("/api/profile-bar/step", { direction: "next" });
      expect(Date.now() - started).toBeGreaterThanOrEqual(290);
      expect((await activations(second)).at(-1)).toEqual({});
    });

    it("on X11 a bar switch does not wait for a token", async () => {
      await start();
      const [first] = await twoTabs();
      const started = Date.now();
      await post("/api/profile-bar/switch", { id: first });
      expect(Date.now() - started).toBeLessThan(290);
    });
  });
});
