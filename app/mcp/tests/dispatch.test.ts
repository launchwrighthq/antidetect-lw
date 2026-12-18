// Error paths of the tool dispatcher. An unknown tool is a protocol error and
// throws. A tool on an unlaunched engine, or with a bad argument, returns an
// isError result so the agent sees the reason and can self-correct.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { mcpToolNames } from "@antidetect/contracts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createToolDispatcher, type ToolDispatcher } from "../src/index.ts";
import { fakeController, singleResolver } from "./fakeController.ts";

function errorText(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

function dispatcher(): ToolDispatcher {
  return createToolDispatcher(singleResolver(fakeController()));
}

describe("createToolDispatcher", () => {
  it("throws for an unknown tool name", async () => {
    await expect(dispatcher().call("frobnicate", {})).rejects.toThrowError(/unknown tool/);
  });

  it("knows every contract tool", async () => {
    for (const name of mcpToolNames) {
      await expect(dispatcher().call(name, {})).resolves.toBeDefined();
    }
  });

  it("returns an isError result before launch", async () => {
    const result = await dispatcher().call("snapshot", {});
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe("not_launched: launch first");
  });

  it("returns an isError result for a missing required argument", async () => {
    const controller = fakeController();
    await controller.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/arg-profile" });
    const result = await createToolDispatcher(singleResolver(controller)).call("navigate", {});
    expect(result.isError).toBe(true);
    expect(errorText(result)).toContain("url must be a string");
  });
});
