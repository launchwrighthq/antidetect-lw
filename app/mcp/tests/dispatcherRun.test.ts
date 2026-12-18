// The HTTP form of the dispatcher (python-client spec 2.3, D2). run returns the
// handler result or throws the error as it is, so the core maps its code. call
// and run share one ProfileQueue, and call keeps its MCP behavior.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { mcpToolNames } from "@antidetect/contracts";
import { createToolDispatcher, ToolArgumentError, ToolError, toolResultJson } from "../src/index.ts";
import { resolverFor } from "./fakeController.ts";
import { actionCalls, scriptedController } from "./scriptedController.ts";

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

function engineError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

describe("ToolDispatcher.run", () => {
  it("knows every contract tool and no other name", () => {
    const dispatcher = createToolDispatcher(resolverFor([]));
    for (const name of mcpToolNames) expect(dispatcher.has(name), name).toBe(true);
    expect(dispatcher.has("frobnicate")).toBe(false);
    expect(dispatcher.has("toString")).toBe(false);
  });

  it("returns the handler result as it is", async () => {
    const controller = scriptedController({ navigate: ({ url }) => ({ url, status: 200 }) });
    const dispatcher = createToolDispatcher(resolverFor([{ id: "a1", name: "Alpha", controller }]));
    const result = await dispatcher.run("navigate", { url: "https://a.test/", waitUntil: "commit", profile: "a1" });
    expect(result.structuredContent).toEqual({ url: "https://a.test/", status: 200 });
    expect(toolResultJson(result)).toEqual({ url: "https://a.test/", status: 200 });
  });

  it("throws unknown_tool for a name no handler serves", async () => {
    const run = createToolDispatcher(resolverFor([])).run("frobnicate", {});
    await expect(run).rejects.toBeInstanceOf(ToolError);
    await expect(run).rejects.toMatchObject({ code: "unknown_tool" });
  });

  it("throws a ToolArgumentError for a wrong argument, and call keeps the bare message", async () => {
    const controller = scriptedController({});
    const dispatcher = createToolDispatcher(resolverFor([{ id: "a1", name: "Alpha", controller }]));
    await expect(dispatcher.run("navigate", { url: 5, profile: "a1" })).rejects.toBeInstanceOf(ToolArgumentError);
    await expect(dispatcher.run("snapshot", { profile: 7 })).rejects.toBeInstanceOf(ToolArgumentError);
    expect(text(await dispatcher.call("navigate", { url: 5, profile: "a1" }))).toBe("url must be a string");
    expect(actionCalls(controller)).toEqual([]);
  });

  it("throws the engine error with its code, and call prefixes the code", async () => {
    const controller = scriptedController({
      snapshot: () => {
        throw engineError("no_such_ref", "no element e9");
      },
    });
    const dispatcher = createToolDispatcher(resolverFor([{ id: "a1", name: "Alpha", controller }]));
    await expect(dispatcher.run("snapshot", { profile: "a1" })).rejects.toMatchObject({ code: "no_such_ref" });
    expect(text(await dispatcher.call("snapshot", { profile: "a1" }))).toBe("no_such_ref: no element e9");
  });

  it("puts run and call on one profile into one queue", async () => {
    const log: string[] = [];
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const controller = scriptedController({
      navigate: async ({ url }) => {
        log.push(`start ${url}`);
        if (url.endsWith("first/")) await held;
        log.push(`end ${url}`);
        return { url };
      },
    });
    const dispatcher = createToolDispatcher(resolverFor([{ id: "a1", name: "Alpha", controller }]));
    const first = dispatcher.run("navigate", { url: "https://first/", waitUntil: "commit", profile: "a1" });
    const second = dispatcher.call("navigate", { url: "https://second/", waitUntil: "commit", profile: "a1" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(log).toEqual(["start https://first/"]);
    release();
    await Promise.all([first, second]);
    expect(log).toEqual(["start https://first/", "end https://first/", "start https://second/", "end https://second/"]);
  });
});

describe("ToolDispatcher.runOnTab", () => {
  function tabNavigator(log: string[], held: Promise<void>) {
    return scriptedController({
      navigate: async ({ url, tab }) => {
        log.push(`tool start ${tab} ${url}`);
        await held;
        log.push(`tool end ${tab} ${url}`);
        return { url };
      },
    });
  }

  it("queues a runOnTab task behind a tool call on the same tab", async () => {
    const log: string[] = [];
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const dispatcher = createToolDispatcher(
      resolverFor([{ id: "a1", name: "Alpha", controller: tabNavigator(log, held) }]),
    );
    const tool = dispatcher.run("navigate", { url: "https://a.test/", waitUntil: "commit", tab: "t1", profile: "a1" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const task = dispatcher.runOnTab("a1", "t1", async () => {
      log.push("task t1");
      return 7;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(log).toEqual(["tool start t1 https://a.test/"]);
    release();
    const [, value] = await Promise.all([tool, task]);
    expect(value).toBe(7);
    expect(log).toEqual(["tool start t1 https://a.test/", "tool end t1 https://a.test/", "task t1"]);
  });

  it("runs a runOnTab task on another tab while a tool call holds the first", async () => {
    const log: string[] = [];
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const dispatcher = createToolDispatcher(
      resolverFor([{ id: "a1", name: "Alpha", controller: tabNavigator(log, held) }]),
    );
    const tool = dispatcher.run("navigate", { url: "https://a.test/", waitUntil: "commit", tab: "t1", profile: "a1" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await dispatcher.runOnTab("a1", "t2", async () => {
      log.push("task t2");
    });
    expect(log).toEqual(["tool start t1 https://a.test/", "task t2"]);
    release();
    await tool;
  });

  it("passes the error of a task through and keeps the lane open", async () => {
    const dispatcher = createToolDispatcher(resolverFor([]));
    await expect(
      dispatcher.runOnTab("a1", "t1", async () => {
        throw new Error("gesture failed");
      }),
    ).rejects.toThrow("gesture failed");
    await expect(dispatcher.runOnTab("a1", "t1", async () => "next")).resolves.toBe("next");
  });
});

describe("toolResultJson", () => {
  it("turns a screenshot image into pngBase64", () => {
    expect(toolResultJson({ content: [{ type: "image", data: "AAAA", mimeType: "image/png" }] })).toEqual({
      pngBase64: "AAAA",
    });
  });

  it("refuses a result with no JSON and no image", () => {
    expect(() => toolResultJson({ content: [{ type: "text", text: "x" }] })).toThrow(/no JSON and no image/);
  });
});
