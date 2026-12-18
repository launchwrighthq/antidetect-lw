// The dispatcher refusal of window-synchronizer spec 2.11 (D14): an input tool
// on a profile that a sync holds fails with sync_active, and a read tool runs.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { mcpToolNames } from "@antidetect/contracts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createToolDispatcher, INPUT_TOOLS, isInputTool, ToolError, type InputGuard } from "../src/index.ts";
import { fakeController, resolverFor, type InProcessController } from "./fakeController.ts";

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

interface Setup {
  follower: InProcessController;
  free: InProcessController;
  dispatcher: ReturnType<typeof createToolDispatcher>;
}

async function launched(userDataDir: string): Promise<InProcessController> {
  const controller = fakeController();
  await controller.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir });
  return controller;
}

async function setup(): Promise<Setup> {
  const follower = await launched("/tmp/sync-guard-follower");
  const free = await launched("/tmp/sync-guard-free");
  const guard: InputGuard = (profileId) => (profileId === "f1" ? { leaderName: "Leader One" } : undefined);
  const resolver = resolverFor([
    { id: "f1", name: "Follower", controller: follower },
    { id: "u1", name: "Free", controller: free },
  ]);
  return { follower, free, dispatcher: createToolDispatcher(resolver, { inputGuard: guard }) };
}

async function firstRef(dispatcher: Setup["dispatcher"], profile: string): Promise<string> {
  const result = await dispatcher.run("snapshot", { profile });
  const elements = (result.structuredContent as { elements: { ref: string }[] }).elements;
  const ref = elements[0]?.ref;
  if (!ref) throw new Error("the fake page has no element");
  return ref;
}

describe("input guard during a sync", () => {
  it("run throws sync_active naming the leader for click on a guarded profile", async () => {
    const { follower, dispatcher } = await setup();
    const before = follower.engine.inputEvents.length;
    const run = dispatcher.run("click", { ref: "e2", profile: "f1" });
    await expect(run).rejects.toBeInstanceOf(ToolError);
    await expect(run).rejects.toMatchObject({ code: "sync_active", message: expect.stringContaining("Leader One") });
    expect(follower.engine.inputEvents.length).toBe(before);
  });

  it("call returns an isError result with the sync_active code", async () => {
    const { dispatcher } = await setup();
    const result = await dispatcher.call("click", { ref: "e2", profile: "f1" });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^sync_active: .*Leader One/);
  });

  it("refuses a profile-wide input tool such as new_tab", async () => {
    const { dispatcher } = await setup();
    await expect(dispatcher.run("new_tab", { profile: "f1" })).rejects.toMatchObject({ code: "sync_active" });
  });

  it("refuses pin_tab, unpin_tab and move_tab on a guarded profile", async () => {
    const { dispatcher } = await setup();
    for (const [name, args] of [["pin_tab", {}], ["unpin_tab", {}], ["move_tab", { window: "new" }]] as const) {
      await expect(dispatcher.run(name, { ...args, tab: "tab-1", profile: "f1" }), name).rejects.toMatchObject({ code: "sync_active" });
    }
  });

  it("runs snapshot on a guarded profile", async () => {
    const { dispatcher } = await setup();
    const result = await dispatcher.call("snapshot", { profile: "f1" });
    expect(result.isError).toBeFalsy();
  });

  it("runs click on an unguarded profile", async () => {
    const { free, dispatcher } = await setup();
    const ref = await firstRef(dispatcher, "u1");
    const before = free.engine.inputEvents.length;
    const result = await dispatcher.call("click", { ref, profile: "u1" });
    expect(result.isError, text(result)).toBeFalsy();
    expect(free.engine.inputEvents.length).toBeGreaterThan(before);
  });

  it("runs click with no guard at all", async () => {
    const controller = await launched("/tmp/sync-guard-alone");
    const dispatcher = createToolDispatcher(resolverFor([{ id: "f1", name: "Follower", controller }]));
    const ref = await firstRef(dispatcher, "f1");
    expect((await dispatcher.call("click", { ref, profile: "f1" })).isError).toBeFalsy();
  });
});

describe("INPUT_TOOLS", () => {
  it("names only contract tools", () => {
    const contract = new Set<string>(mcpToolNames);
    for (const name of INPUT_TOOLS) expect(contract.has(name), name).toBe(true);
  });

  it("holds the locator actions and no read tool", () => {
    expect(isInputTool("locator_click")).toBe(true);
    expect(isInputTool("locator_fill")).toBe(true);
    expect(isInputTool("set_dialog_policy")).toBe(true);
    expect(isInputTool("snapshot")).toBe(false);
    expect(isInputTool("locator_query")).toBe(false);
    expect(isInputTool("screenshot")).toBe(false);
  });

  it("holds each phase 2 tool of agent-input-gaps spec 2.12, and run refuses each on a sync profile", async () => {
    const phase2 = ["mouse_down", "mouse_up", "keyboard_down", "keyboard_up", "keyboard_insert_text", "touch_pinch", "touch_rotate"];
    for (const name of phase2) expect(isInputTool(name), name).toBe(true);
    const { follower, dispatcher } = await setup();
    const before = follower.engine.inputEvents.length;
    for (const name of phase2) {
      await expect(dispatcher.run(name, { profile: "f1", key: "a", text: "a", x: 1, y: 1, scale: 2, degrees: 9 }), name).rejects.toMatchObject({ code: "sync_active" });
    }
    expect(follower.engine.inputEvents.length).toBe(before);
  });

  it("holds each phase 1 tool of agent-input-gaps spec 2.12", () => {
    for (const name of ["go_back", "go_forward", "reload", "double_click_at", "locator_hold", "mouse_press"]) {
      expect(isInputTool(name), name).toBe(true);
    }
  });
});
