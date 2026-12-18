// The extension switch of a running session (extension-automation spec 2.2,
// D2, R4). The session manager sends setExtensionAutomation before the launch
// answers. An engine that answers unknown_method marks the session "missing",
// and every extension method then fails with engine_without_extension_automation.
// A stub engine client records each call, so no process runs.

import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { defaultProfileOptions, UNKNOWN_METHOD_CODE, type ProfileOptions } from "@antidetect/contracts";
import { EngineCallError, NO_AUTOMATION_ENDPOINT_CODE, type EngineClient, type EngineHost } from "@antidetect/engine-host";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import type { BrowserProfile, ProfileStore } from "@antidetect/profiles";
import { createSessionManager, type DeviceDb } from "../src/index.ts";

interface Call {
  method: string;
  params: unknown;
}

type Answer = (method: string, params: unknown) => unknown;

const profile: BrowserProfile = {
  id: "p1",
  name: "P1",
  status: "new",
  deviceProfileId: "dev-desktop",
  userDataDir: join(tmpdir(), "antidetect-ext-session", "p1"),
  seeds: { canvas: "c", audio: "a", webgl: "w", rects: "r" },
  createdAt: new Date().toISOString(),
};

const deviceDb: DeviceDb = {
  getConfig: () => sampleDesktopConfig(),
  getRow: () => null,
  listRows: () => [],
  close: () => {},
};

const unknownMethod = (): never => {
  throw new EngineCallError(UNKNOWN_METHOD_CODE, "unknown method");
};

function optionsWith(extensions: boolean): ProfileOptions {
  const defaults = defaultProfileOptions();
  return { ...defaults, automation: { ...defaults.automation, extensions } };
}

function setup(options: ProfileOptions, answer: Answer = () => ({})) {
  const calls: Call[] = [];
  let closes = 0;
  const client = {
    call: async (method: string, params: unknown) => {
      calls.push({ method, params });
      return answer(method, params);
    },
    close: async () => {},
  } as unknown as EngineClient;
  const engineHost: EngineHost = {
    launch: async (launch) => ({
      sessionId: "s1",
      socketPath: launch.socketPath,
      pid: 1,
      client,
      cdp: null,
      exited: new Promise(() => {}),
      close: async () => {
        closes += 1;
      },
    }),
  };
  const sessions = createSessionManager({
    engineHost,
    profiles: { get: async () => profile, update: async () => profile } as unknown as ProfileStore,
    deviceDb,
    proxyConfigFor: () => Promise.resolve(null),
    optionsFor: () => options,
  });
  const methods = (): string[] => calls.map((call) => call.method);
  return { sessions, calls, methods, closes: () => closes };
}

describe("setExtensionAutomation at launch (D2)", () => {
  it("sends the switch value before the launch answers and marks the engine ready", async () => {
    for (const enabled of [false, true]) {
      const { sessions, calls } = setup(optionsWith(enabled));
      const session = await sessions.launch("p1");
      expect(calls).toEqual([{ method: "setExtensionAutomation", params: { enabled } }]);
      expect(session.extensionAutomationEngine).toBe("ready");
      expect(session.extensionAutomation).toBe(enabled);
      await sessions.stopAll();
    }
  });

  it("stops the engine and fails the launch when the engine refuses the switch", async () => {
    const { sessions, closes } = setup(optionsWith(true), () => {
      throw new EngineCallError("busy", "the engine is busy");
    });
    await expect(sessions.launch("p1")).rejects.toThrow(/refused setExtensionAutomation true after the launch: the engine is busy/);
    expect(closes()).toBe(1);
    expect(sessions.get("p1")).toBeUndefined();
  });

  it("sends a saved value to the running engine", async () => {
    const { sessions, calls } = setup(optionsWith(false));
    const session = await sessions.launch("p1");
    await session.setExtensionAutomation!(true);
    expect(calls.at(-1)).toEqual({ method: "setExtensionAutomation", params: { enabled: true } });
    expect(session.extensionAutomation).toBe(true);
  });
});

describe("an engine without extension automation (R4)", () => {
  it("launches, reads missing, and refuses every extension method without a call", async () => {
    const { sessions, methods } = setup(optionsWith(true), (method) =>
      method === "setExtensionAutomation" ? unknownMethod() : { tabs: [] },
    );
    const session = await sessions.launch("p1");
    expect(session.extensionAutomationEngine).toBe("missing");

    for (const [method, params] of [
      ["listExtensions", {}],
      ["runExtensionAction", { extension: "a".repeat(32) }],
      ["openExtensionPage", { extension: "a".repeat(32) }],
      ["readExtensionPrompts", {}],
      ["runExtensionMenuItem", { x: 1, y: 2, extension: "a".repeat(32), item: "i" }],
    ] as const) {
      await expect(session.controller.call(method, params as never)).rejects.toMatchObject({
        code: "engine_without_extension_automation",
      });
    }
    await expect(session.unloadExtensions!(["a".repeat(32)])).rejects.toMatchObject({ code: "engine_without_extension_automation" });
    await session.setExtensionAutomation!(false);
    expect(methods()).toEqual(["setExtensionAutomation"]);
    expect(await session.controller.call("listTabs", {})).toEqual({ tabs: [] });
  });

  it("reads missing for an engine build with no automation endpoint, which launches as a plain browser", async () => {
    const { sessions } = setup(optionsWith(false), () => {
      throw new EngineCallError(NO_AUTOMATION_ENDPOINT_CODE, "no automation endpoint");
    });
    const session = await sessions.launch("p1");
    expect(session.extensionAutomationEngine).toBe("missing");
  });

  it("marks a ready engine missing when an extension method answers unknown_method", async () => {
    const { sessions } = setup(optionsWith(true), (method) => (method === "listExtensions" ? unknownMethod() : {}));
    const session = await sessions.launch("p1");
    await expect(session.controller.call("listExtensions", {})).rejects.toMatchObject({ code: "engine_without_extension_automation" });
    expect(session.extensionAutomationEngine).toBe("missing");
  });
});

describe("the controller routes each extension method to the engine", () => {
  it("passes the params and the tab, and unwraps nothing the engine answers", async () => {
    const answers: Record<string, unknown> = {
      listExtensions: { extensions: [] },
      runExtensionAction: { outcome: "clicked" },
      openExtensionPage: { tab: "tab-4" },
      openExtensionSidePanel: { tab: "panel-2" },
      evaluateExtensionBackground: { ok: true, json: 1 },
      readExtensionPrompts: { prompts: [] },
      answerExtensionPrompt: { accepted: true },
      setExtensionSiteAccess: { access: "on_click" },
      runExtensionCommand: { ran: true },
      listExtensionMenuItems: { items: [] },
      runExtensionMenuItem: { ran: true },
      unloadExtensions: { unloaded: ["e"], failed: [] },
    };
    const { sessions, calls } = setup(optionsWith(true), (method) => answers[method] ?? {});
    const { controller } = await sessions.launch("p1");
    const id = "e".repeat(32);
    const sent: Array<[string, Record<string, unknown>]> = [
      ["listExtensions", {}],
      ["runExtensionAction", { extension: id, window: "window-1" }],
      ["openExtensionPage", { extension: id, path: "options.html", window: false }],
      ["openExtensionSidePanel", { extension: id }],
      ["evaluateExtensionBackground", { extension: id, script: "1", context: "worker" }],
      ["readExtensionPrompts", {}],
      ["answerExtensionPrompt", { id: "prompt-1", accept: true }],
      ["setExtensionSiteAccess", { extension: id, access: "on_click" }],
      ["runExtensionCommand", { extension: id, command: "go", tab: "tab-1" }],
      ["listExtensionMenuItems", { x: 3, y: 4, tab: "tab-1" }],
      ["runExtensionMenuItem", { x: 3, y: 4, extension: id, item: "copy", frameId: "f1", tab: "tab-1" }],
      ["unloadExtensions", { ids: [id] }],
    ];
    for (const [method, params] of sent) {
      expect(await controller.call(method as never, params as never)).toEqual(answers[method]);
    }
    expect(calls.slice(1)).toEqual(sent.map(([method, params]) => ({ method, params })));
  });

  it("drops the folders of an unloaded extension from the session", async () => {
    const id = "f".repeat(32);
    const kept = "g".repeat(32);
    const { sessions } = setup(optionsWith(true), (method) => (method === "unloadExtensions" ? { unloaded: [id], failed: [] } : {}));
    const session = await sessions.launch("p1");
    session.extensionFolders.push(join("/lib", id, "1.0.0"), join("/lib", kept, "2.0.0"));
    expect(await session.unloadExtensions!([id])).toEqual({ unloaded: [id], failed: [] });
    expect(session.extensionFolders).toEqual([join("/lib", kept, "2.0.0")]);
  });
});
