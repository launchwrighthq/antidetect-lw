// The Allow agents switch (app spec D26, R32) in the dispatcher: call, the MCP
// form, refuses a profile whose switch is off and list_profiles leaves it out.
// run, the form of the core's own warm-up robot, reads no switch.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { PROFILE_LIFECYCLE_TOOL_NAMES } from "@antidetect/contracts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createToolDispatcher, type AgentGuard, type ProfileInfo, type ProfileLifecyclePort } from "../src/index.ts";
import { fakeController, resolverFor, type InProcessController } from "./fakeController.ts";

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

async function launched(userDataDir: string): Promise<InProcessController> {
  const controller = fakeController();
  await controller.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir });
  return controller;
}

const NAMES: Record<string, string> = { closed: "Closed One", open: "Open One" };
const guard: AgentGuard = (profileId) => (profileId === "closed" ? { profileName: NAMES[profileId]! } : undefined);

function lifecyclePort(calls: string[]): ProfileLifecyclePort {
  return {
    find: (profile) => ({ id: profile, name: NAMES[profile] ?? profile }),
    async launch(id, display) {
      calls.push(`launch ${id}`);
      return { display: display ?? "hidden", startPagesOpened: 0 };
    },
    async stop(id) {
      calls.push(`stop ${id}`);
    },
    async focus(id) {
      calls.push(`focus ${id}`);
      return { id, display: "visible" };
    },
    async show(id) {
      calls.push(`show ${id}`);
      return { display: "visible", restarted: false };
    },
    async hide(id) {
      calls.push(`hide ${id}`);
      return { display: "hidden" };
    },
    async delete(id) {
      calls.push(`delete ${id}`);
      return { trashed: true };
    },
  };
}

async function setup(focused: "closed" | "open" = "open") {
  const closed = await launched("/tmp/agent-guard-closed");
  const open = await launched("/tmp/agent-guard-open");
  const calls: string[] = [];
  const resolver = resolverFor([
    { id: "closed", name: NAMES.closed!, controller: closed, focused: focused === "closed" },
    { id: "open", name: NAMES.open!, controller: open, focused: focused === "open" },
  ]);
  const dispatcher = createToolDispatcher(resolver, { agentGuard: guard, profiles: lifecyclePort(calls) });
  return { dispatcher, calls };
}

const REFUSAL = /^agents_not_allowed: profile "Closed One" \(closed\) does not allow agents; turn on "Allow agents to drive this profile" in its editor, Automation group$/;

describe("agent guard", () => {
  it("call refuses a tool on a profile with Allow agents off, by id and by name", async () => {
    const { dispatcher } = await setup();
    expect(text(await dispatcher.call("snapshot", { profile: "closed" }))).toMatch(REFUSAL);
    expect(text(await dispatcher.call("list_tabs", { profile: "Closed One" }))).toMatch(REFUSAL);
    expect((await dispatcher.call("snapshot", { profile: "open" })).isError).toBeFalsy();
  });

  it("call refuses the focused profile when a call names none and its switch is off", async () => {
    const { dispatcher } = await setup("closed");
    expect(text(await dispatcher.call("snapshot", {}))).toMatch(REFUSAL);
  });

  it("call refuses each profile lifecycle tool before the port acts", async () => {
    const { dispatcher, calls } = await setup();
    for (const name of PROFILE_LIFECYCLE_TOOL_NAMES) {
      expect(text(await dispatcher.call(name, { profile: "closed" })), name).toMatch(REFUSAL);
    }
    expect(calls).toEqual([]);
    expect((await dispatcher.call("stop_profile", { profile: "open" })).isError).toBeFalsy();
    expect(calls).toEqual(["stop open"]);
  });

  it("list_profiles over call leaves out a profile with Allow agents off", async () => {
    const { dispatcher } = await setup();
    const listed = (await dispatcher.call("list_profiles", {})).structuredContent as { profiles: ProfileInfo[] };
    expect(listed.profiles.map((profile) => profile.id)).toEqual(["open"]);
  });

  it("run reads no switch, so the core's own robot drives every profile", async () => {
    const { dispatcher } = await setup();
    expect((await dispatcher.run("snapshot", { profile: "closed" })).isError).toBeFalsy();
    const listed = (await dispatcher.run("list_profiles", {})).structuredContent as { profiles: ProfileInfo[] };
    expect(listed.profiles.map((profile) => profile.id)).toEqual(["closed", "open"]);
  });
});
