// The extension lifecycle tools of extension-automation spec 2.8 in the
// dispatcher: the profile each tool hands the port, launched or stopped, the
// result, and the codes it passes on. The core runs the same tools on the fake
// engine against the library.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { EXTENSION_LIFECYCLE_TOOL_NAMES, type ExtensionEntry } from "@antidetect/contracts";
import { createToolDispatcher, ToolError, type ExtensionLifecyclePort, type ProfileLifecyclePort } from "../src/index.ts";
import { resolverFor } from "./fakeController.ts";
import { scriptedController } from "./scriptedController.ts";

const WALLET = "nkbihfbeogaeaoehlefnkodbefgpgknn";

const ENTRY: ExtensionEntry = {
  id: WALLET,
  name: "Wallet",
  version: "12.0.0",
  manifestVersion: 3,
  action: { title: "Wallet", popup: true },
  sidePanel: false,
  worker: true,
  optionsPage: false,
  commands: [{ name: "_execute_action", description: "", shortcut: "Alt+Shift+M" }],
  siteAccess: "on_all_sites",
  loaded: false,
  inLaunchSet: true,
  source: "profile",
};

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

interface RecordingPort extends ExtensionLifecyclePort {
  calls: unknown[][];
  // Set by a test: the error every next call throws.
  refusal?: Error;
}

function recordingPort(): RecordingPort {
  const port: RecordingPort = {
    calls: [],
    async list(profileId) {
      port.calls.push(["list", profileId]);
      if (port.refusal) throw port.refusal;
      return [ENTRY];
    },
    async install(profileId, source) {
      port.calls.push(["install", profileId, source]);
      if (port.refusal) throw port.refusal;
      return { entry: ENTRY, permissions: ["storage", "https://*/*"] };
    },
    async setEnabled(profileId, extensionId, enabled) {
      port.calls.push(["setEnabled", profileId, extensionId, enabled]);
      if (port.refusal) throw port.refusal;
      return { ...ENTRY, loaded: enabled };
    },
    async removeData(profileId, extensionId) {
      port.calls.push(["removeData", profileId, extensionId]);
      if (port.refusal) throw port.refusal;
      return { removesAt: "next_launch" };
    },
  };
  return port;
}

// Finds the stopped profile "s1" (Stopped) and the launched "a1" (Alpha).
const profiles: ProfileLifecyclePort = {
  find(profile) {
    if (profile === "s1" || profile === "Stopped") return { id: "s1", name: "Stopped" };
    if (profile === "a1" || profile === "Alpha") return { id: "a1", name: "Alpha" };
    throw new ToolError("invalid_argument", `no profile "${profile}"`);
  },
  launch: () => Promise.reject(new Error("not in this test")),
  stop: () => Promise.reject(new Error("not in this test")),
  focus: () => Promise.reject(new Error("not in this test")),
  show: () => Promise.reject(new Error("not in this test")),
  hide: () => Promise.reject(new Error("not in this test")),
  delete: () => Promise.reject(new Error("not in this test")),
};

function setup(options: { guarded?: string } = {}) {
  const port = recordingPort();
  const controller = scriptedController({});
  const resolver = resolverFor([{ id: "a1", name: "Alpha", controller, focused: true }]);
  const agentGuard = (profileId: string) => (profileId === options.guarded ? { profileName: "Closed" } : undefined);
  const dispatcher = createToolDispatcher(resolver, { profiles, extensionLifecycle: port, agentGuard });
  return { port, controller, dispatcher };
}

describe("extension lifecycle tools", () => {
  it("serves every lifecycle tool of the contract", () => {
    const { dispatcher } = setup();
    for (const name of EXTENSION_LIFECYCLE_TOOL_NAMES) expect(dispatcher.has(name), name).toBe(true);
  });

  it("list_extensions works on a stopped profile and on the focused one, with no engine call", async () => {
    const { port, controller, dispatcher } = setup();
    expect((await dispatcher.call("list_extensions", { profile: "Stopped" })).structuredContent).toEqual({ extensions: [ENTRY] });
    await dispatcher.call("list_extensions", {});
    expect(port.calls).toEqual([
      ["list", "s1"],
      ["list", "a1"],
    ]);
    expect(controller.calls).toEqual([]);
  });

  it("install_extension, set_extension_enabled and remove_extension_data hand their arguments to the port", async () => {
    const { port, dispatcher } = setup();
    const installed = await dispatcher.call("install_extension", { source: "https://chromewebstore.google.com/detail/x/" + WALLET, profile: "s1" });
    expect(installed.structuredContent).toEqual({ entry: ENTRY, permissions: ["storage", "https://*/*"] });
    const enabled = await dispatcher.call("set_extension_enabled", { extension: WALLET, enabled: true, profile: "Alpha" });
    expect(enabled.structuredContent).toEqual({ ...ENTRY, loaded: true });
    await dispatcher.call("set_extension_enabled", { extension: WALLET, enabled: false, profile: "s1" });
    const removed = await dispatcher.call("remove_extension_data", { extension: WALLET, profile: "s1" });
    expect(removed.structuredContent).toEqual({ removesAt: "next_launch" });
    expect(port.calls).toEqual([
      ["install", "s1", "https://chromewebstore.google.com/detail/x/" + WALLET],
      ["setEnabled", "a1", WALLET, true],
      ["setEnabled", "s1", WALLET, false],
      ["removeData", "s1", WALLET],
    ]);
  });

  it("refuses a wrong argument and an unknown profile before the port acts", async () => {
    const { port, dispatcher } = setup();
    const cases: [string, Record<string, unknown>, string][] = [
      ["set_extension_enabled", { extension: WALLET, enabled: "yes", profile: "s1" }, "enabled must be a boolean"],
      ["set_extension_enabled", { enabled: true, profile: "s1" }, "extension must be a string"],
      ["install_extension", { profile: "s1" }, "source must be a string"],
      ["remove_extension_data", { extension: WALLET, profile: "Gamma" }, 'invalid_argument: no profile "Gamma"'],
    ];
    for (const [name, args, message] of cases) {
      const result = await dispatcher.call(name, args);
      expect(result.isError, name).toBe(true);
      expect(text(result), name).toBe(message);
    }
    expect(port.calls).toEqual([]);
  });

  it("passes the port codes, extension_automation_off among them, as they are", async () => {
    const { port, dispatcher } = setup();
    port.refusal = new ToolError("extension_automation_off", 'turn on "Let agents drive extensions" in the Automation group');
    expect(text(await dispatcher.call("list_extensions", { profile: "s1" }))).toBe(
      'extension_automation_off: turn on "Let agents drive extensions" in the Automation group',
    );
    port.refusal = new ToolError("extension_not_in_library", `no library entry ${WALLET}`);
    await expect(dispatcher.run("remove_extension_data", { extension: WALLET, profile: "s1" })).rejects.toMatchObject({
      code: "extension_not_in_library",
    });
  });

  it("refuses a profile that does not allow agents, and run reads no guard", async () => {
    const { port, dispatcher } = setup({ guarded: "s1" });
    expect(text(await dispatcher.call("list_extensions", { profile: "s1" }))).toMatch(/^agents_not_allowed: /);
    expect(port.calls).toEqual([]);
    await dispatcher.run("list_extensions", { profile: "s1" });
    expect(port.calls).toEqual([["list", "s1"]]);
  });

  it("names the missing service when the server has no extension port", async () => {
    const dispatcher = createToolDispatcher(resolverFor([]));
    expect(text(await dispatcher.call("list_extensions", { profile: "s1" }))).toBe(
      "extensions_unavailable: list_extensions needs the core extension service, and this server has none",
    );
  });
});
