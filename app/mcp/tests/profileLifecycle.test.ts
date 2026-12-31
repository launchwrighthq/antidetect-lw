// The profile lifecycle tools in the dispatcher (agent-windows-without-frames
// spec 2.4, agent-display spec 2.7, agent-delete-profile spec): the arguments
// each tool hands the profile lifecycle port, its result, and the codes it
// passes on. The core test
// mcpProfileLifecycle.test.ts runs the same tools on the fake engine.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { PROFILE_LIFECYCLE_TOOL_NAMES } from "@antidetect/contracts";
import { createToolDispatcher, ToolError, type ProfileLifecyclePort } from "../src/index.ts";
import { resolverFor } from "./fakeController.ts";

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

function coded(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

interface RecordingPort extends ProfileLifecyclePort {
  calls: unknown[][];
  // Set by a test: the error each call but find and stop throws.
  refusal?: Error;
  // Set by a test: the gap of a host with no hidden display.
  displayReason?: string;
}

function recordingPort(): RecordingPort {
  const port: RecordingPort = {
    calls: [],
    find(profile) {
      if (profile !== "a1" && profile !== "Alpha") throw new ToolError("invalid_argument", `no profile "${profile}"`);
      return { id: "a1", name: "Alpha" };
    },
    async launch(id, display, startPages) {
      port.calls.push(["launch", id, display, startPages]);
      if (port.refusal) throw port.refusal;
      const startPagesOpened = startPages ? 2 : 0;
      if (port.displayReason) return { display: "visible", displayReason: port.displayReason, startPagesOpened };
      return { display: display ?? "hidden", startPagesOpened };
    },
    async stop(id) {
      port.calls.push(["stop", id]);
    },
    async focus(id) {
      port.calls.push(["focus", id]);
      if (port.refusal) throw port.refusal;
      return { id, display: "hidden" };
    },
    async show(id) {
      port.calls.push(["show", id]);
      if (port.refusal) throw port.refusal;
      return { display: "visible", restarted: false };
    },
    async hide(id) {
      port.calls.push(["hide", id]);
      if (port.refusal) throw port.refusal;
      return { display: "hidden" };
    },
    async delete(id, permanent) {
      port.calls.push(["delete", id, permanent]);
      if (port.refusal) throw port.refusal;
      return { trashed: !permanent };
    },
  };
  return port;
}

describe("profile lifecycle tools", () => {
  it("launch_profile leaves an absent display to the setting and passes an explicit one (R3)", async () => {
    const port = recordingPort();
    const dispatcher = createToolDispatcher(resolverFor([]), { profiles: port });
    const byName = await dispatcher.call("launch_profile", { profile: "Alpha" });
    expect(byName.structuredContent).toEqual({ id: "a1", name: "Alpha", display: "hidden", startPagesOpened: 2 });
    const visible = await dispatcher.call("launch_profile", { profile: "a1", display: "visible", startPages: false });
    expect(visible.structuredContent).toEqual({ id: "a1", name: "Alpha", display: "visible", startPagesOpened: 0 });
    await dispatcher.call("launch_profile", { profile: "a1", display: "hidden" });
    expect(port.calls).toEqual([
      ["launch", "a1", undefined, true],
      ["launch", "a1", "visible", false],
      ["launch", "a1", "hidden", true],
    ]);
  });

  it("launch_profile returns why a host with no hidden display opened the profile visible (R3)", async () => {
    const port = recordingPort();
    port.displayReason = "a hidden display is not available: no kwin_wayland on PATH";
    const dispatcher = createToolDispatcher(resolverFor([]), { profiles: port });
    expect((await dispatcher.call("launch_profile", { profile: "Alpha" })).structuredContent).toEqual({
      id: "a1",
      name: "Alpha",
      display: "visible",
      displayReason: "a hidden display is not available: no kwin_wayland on PATH",
      startPagesOpened: 2,
    });
  });

  it("launch_profile refuses a wrong argument before the port launches", async () => {
    const port = recordingPort();
    const dispatcher = createToolDispatcher(resolverFor([]), { profiles: port });
    const cases: [Record<string, unknown>, string][] = [
      [{ profile: "Alpha", display: "sideways" }, 'invalid_display: display "sideways" is not "visible" or "hidden"'],
      [{ profile: "Alpha", startPages: "no" }, "startPages must be a boolean"],
      [{ profile: "Gamma" }, 'invalid_argument: no profile "Gamma"'],
      [{}, "profile must be a string"],
    ];
    for (const [args, message] of cases) {
      const result = await dispatcher.call("launch_profile", args);
      expect(result.isError, JSON.stringify(args)).toBe(true);
      expect(text(result)).toBe(message);
    }
    expect(port.calls).toEqual([]);
  });

  it("passes on each launch and focus error code of the core", async () => {
    const port = recordingPort();
    const dispatcher = createToolDispatcher(resolverFor([]), { profiles: port });
    for (const code of ["already_running", "display_unavailable", "display_failed", "automation_timeout"]) {
      port.refusal = coded(code, "refused");
      expect(text(await dispatcher.call("launch_profile", { profile: "Alpha" }))).toBe(`${code}: refused`);
      await expect(dispatcher.run("launch_profile", { profile: "Alpha" })).rejects.toMatchObject({ code });
    }
    port.refusal = coded("not_launched", "profile a1 is not running");
    expect(text(await dispatcher.call("focus_profile", { profile: "Alpha" }))).toBe("not_launched: profile a1 is not running");
  });

  it("stop_profile and focus_profile hand the port the profile id", async () => {
    const port = recordingPort();
    const dispatcher = createToolDispatcher(resolverFor([]), { profiles: port });
    expect((await dispatcher.call("stop_profile", { profile: "Alpha" })).structuredContent).toEqual({ id: "a1", name: "Alpha" });
    expect((await dispatcher.call("focus_profile", { profile: "Alpha" })).structuredContent).toEqual({ id: "a1", display: "hidden" });
    expect(text(await dispatcher.call("stop_profile", { profile: "Gamma" }))).toBe('invalid_argument: no profile "Gamma"');
    expect(port.calls).toEqual([
      ["stop", "a1"],
      ["focus", "a1"],
    ]);
  });

  it("show_profile and hide_profile hand the port the profile id (R4)", async () => {
    const port = recordingPort();
    const dispatcher = createToolDispatcher(resolverFor([]), { profiles: port });
    expect((await dispatcher.call("show_profile", { profile: "Alpha" })).structuredContent).toEqual({ id: "a1", display: "visible", restarted: false });
    expect((await dispatcher.call("hide_profile", { profile: "a1" })).structuredContent).toEqual({ id: "a1", display: "hidden" });
    for (const name of ["show_profile", "hide_profile"]) {
      expect(text(await dispatcher.call(name, { profile: "Gamma" })), name).toBe('invalid_argument: no profile "Gamma"');
      expect(text(await dispatcher.call(name, {})), name).toBe("profile must be a string");
    }
    expect(port.calls).toEqual([
      ["show", "a1"],
      ["hide", "a1"],
    ]);
  });

  it("passes on each show and hide error code of the core (R4)", async () => {
    const port = recordingPort();
    const dispatcher = createToolDispatcher(resolverFor([]), { profiles: port });
    const codes: Record<string, string[]> = {
      show_profile: ["show_not_allowed", "not_launched", "display_unavailable", "display_failed"],
      hide_profile: ["not_agent_session", "not_launched", "engine_too_old", "display_unavailable"],
    };
    for (const [name, refused] of Object.entries(codes)) {
      for (const code of refused) {
        port.refusal = coded(code, "refused");
        const result = await dispatcher.call(name, { profile: "Alpha" });
        expect(result.isError, `${name} ${code}`).toBe(true);
        expect(text(result)).toBe(`${code}: refused`);
      }
    }
  });

  it("delete_profile moves to the trash by default and passes permanent on (agent-delete-profile D1, D5)", async () => {
    const port = recordingPort();
    const dispatcher = createToolDispatcher(resolverFor([]), { profiles: port });
    expect((await dispatcher.call("delete_profile", { profile: "Alpha" })).structuredContent).toEqual({ id: "a1", name: "Alpha", trashed: true });
    expect((await dispatcher.call("delete_profile", { profile: "a1", permanent: true })).structuredContent).toEqual({ id: "a1", name: "Alpha", trashed: false });
    expect(text(await dispatcher.call("delete_profile", { profile: "Alpha", permanent: "yes" }))).toMatch(/permanent/);
    expect(text(await dispatcher.call("delete_profile", { profile: "Gamma" }))).toBe('invalid_argument: no profile "Gamma"');
    port.refusal = coded("stop_first", "profile a1 is running; stop it before you delete it");
    expect(text(await dispatcher.call("delete_profile", { profile: "Alpha" }))).toBe("stop_first: profile a1 is running; stop it before you delete it");
    expect(port.calls).toEqual([
      ["delete", "a1", false],
      ["delete", "a1", true],
      ["delete", "a1", false],
    ]);
  });

  it("answers profiles_unavailable on a server with no profile service", async () => {
    const dispatcher = createToolDispatcher(resolverFor([]));
    for (const name of PROFILE_LIFECYCLE_TOOL_NAMES) {
      expect(dispatcher.has(name), name).toBe(true);
      expect(text(await dispatcher.call(name, { profile: "Alpha" }))).toMatch(/^profiles_unavailable: /);
    }
  });
});
