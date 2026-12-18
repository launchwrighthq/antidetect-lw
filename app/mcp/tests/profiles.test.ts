// Profile selection and ordering of agent-control spec 2.10 (R22). A profile
// argument routes a tool to that controller, calls to two profiles run at once,
// and calls to one profile run in order.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createToolDispatcher, ProfileFilterError, ToolArgumentError } from "../src/index.ts";
import { ProfileQueue } from "../src/profileQueue.ts";
import { resolverFor } from "./fakeController.ts";
import { scriptedController } from "./scriptedController.ts";

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

interface Gate {
  promise: Promise<void>;
  open(): void;
}

function gate(): Gate {
  let open = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

function navigator(log: string[], label: string, gates: Gate[] = []) {
  let index = 0;
  return scriptedController({
    navigate: async ({ url }) => {
      log.push(`${label} start ${url}`);
      await gates[index++]?.promise;
      log.push(`${label} end ${url}`);
      return { url };
    },
    waitForLoadState: () => ({ navigationCount: 1, url: "", phase: "load", idle: true }),
  });
}

describe("profile selection", () => {
  it("routes by id, by exact name, and to the focused profile when omitted", async () => {
    const log: string[] = [];
    const resolver = resolverFor([
      { id: "a1", name: "Alpha", controller: navigator(log, "A") },
      { id: "b2", name: "Beta", controller: navigator(log, "B"), focused: true },
    ]);
    const dispatcher = createToolDispatcher(resolver);
    await dispatcher.call("navigate", { url: "https://one.test/", profile: "a1" });
    await dispatcher.call("navigate", { url: "https://two.test/", profile: "Beta" });
    await dispatcher.call("navigate", { url: "https://three.test/" });
    expect(log.filter((line) => line.includes("end"))).toEqual([
      "A end https://one.test/",
      "B end https://two.test/",
      "B end https://three.test/",
    ]);
  });

  it("puts the selection code first in the error text", async () => {
    const controller = scriptedController({});
    const dispatcher = createToolDispatcher(
      resolverFor([
        { id: "a1", name: "Twin", controller },
        { id: "a2", name: "Twin", controller },
      ]),
    );
    const shared = await dispatcher.call("snapshot", { profile: "Twin" });
    expect(shared.isError).toBe(true);
    expect(text(shared)).toMatch(/^invalid_profile: /);
    const unknown = await dispatcher.call("snapshot", { profile: "Gamma" });
    expect(text(unknown)).toMatch(/^no_such_profile: /);
    expect(controller.calls).toEqual([]);
  });

  it("reports the resolver error when no profile is launched", async () => {
    const result = await createToolDispatcher(resolverFor([])).call("snapshot", {});
    expect(result.isError).toBe(true);
    expect(text(result)).toBe("no launched profile to drive; launch a profile first");
  });

  it("refuses a profile that is not a string", async () => {
    const result = await createToolDispatcher(resolverFor([])).call("snapshot", { profile: 7 });
    expect(text(result)).toBe("profile must be a string");
  });

  it("list_profiles returns the resolver list", async () => {
    const controller = scriptedController({});
    const resolver = resolverFor([
      { id: "a1", name: "Alpha", controller },
      { id: "b2", name: "Beta", controller, focused: true },
    ]);
    const result = await createToolDispatcher(resolver).call("list_profiles", {});
    expect(result.structuredContent).toEqual({ profiles: resolver.list() });
    expect(resolver.list()).toEqual([
      { id: "a1", name: "Alpha", focused: false, launched: true, engine: "fake", cdp: null },
      { id: "b2", name: "Beta", focused: true, launched: true, engine: "fake", cdp: null },
    ]);
  });

  it("list_profiles passes the cdp endpoint of the resolver through, and null for a profile with none", async () => {
    const controller = scriptedController({});
    const cdp = {
      wsEndpoint: "ws://127.0.0.1:4765/cdp/a1/token",
      httpEndpoint: "http://127.0.0.1:4765/cdp/a1/token",
      connected: true,
    };
    const resolver = resolverFor([
      { id: "a1", name: "Alpha", controller, cdp },
      { id: "b2", name: "Beta", controller },
    ]);
    const result = await createToolDispatcher(resolver).call("list_profiles", {});
    const profiles = (result.structuredContent as { profiles: { id: string; cdp: unknown }[] }).profiles;
    expect(profiles.map((profile) => [profile.id, profile.cdp])).toEqual([
      ["a1", cdp],
      ["b2", null],
    ]);
  });
});

describe("list_profiles filters", () => {
  const controller = scriptedController({});
  const labelled = () =>
    resolverFor([
      { id: "a1", name: "Shop Alpha", controller, focused: true, status: "Warming", tags: ["ads", "us"] },
      { id: "b2", name: "Beta", controller, status: "Active", tags: ["ads"] },
      { id: "c3", name: "Shop Gamma", controller, status: "Active", tags: [] },
    ]);

  function ids(result: CallToolResult): string[] {
    return (result.structuredContent as { profiles: { id: string }[] }).profiles.map((entry) => entry.id);
  }

  it("passes search, tag and status to the resolver and lists each entry with its status and tags", async () => {
    const seen: unknown[] = [];
    const inner = labelled();
    const dispatcher = createToolDispatcher({
      resolve: (profile) => inner.resolve(profile),
      list: async (filter) => {
        seen.push(filter);
        return inner.list(filter);
      },
    });
    const result = await dispatcher.call("list_profiles", { search: "shop", tag: "ads", status: "Warming" });
    expect(result.structuredContent).toEqual({
      profiles: [{ id: "a1", name: "Shop Alpha", focused: true, launched: true, engine: "fake", cdp: null, status: "Warming", tags: ["ads", "us"] }],
    });
    await dispatcher.call("list_profiles", { tag: ["us", "ads"] });
    await dispatcher.call("list_profiles", {});
    expect(seen).toEqual([{ search: "shop", tag: ["ads"], status: "Warming" }, { tag: ["us", "ads"] }, {}]);
  });

  it("reads one tag as a list of one and an array as any of its tags", async () => {
    const dispatcher = createToolDispatcher(labelled());
    expect(ids(await dispatcher.call("list_profiles", { tag: "us" }))).toEqual(["a1"]);
    expect(ids(await dispatcher.call("list_profiles", { tag: ["us", "ads"] }))).toEqual(["a1", "b2"]);
    expect(ids(await dispatcher.call("list_profiles", { status: "Active" }))).toEqual(["b2", "c3"]);
  });

  it("passes launched to the resolver for true, false and all, and leaves it out when absent", async () => {
    const seen: unknown[] = [];
    const dispatcher = createToolDispatcher({
      resolve: () => {
        throw new Error("not used");
      },
      list: (filter) => {
        seen.push(filter);
        return [];
      },
    });
    for (const launched of [true, false, "all"]) await dispatcher.call("list_profiles", { launched });
    await dispatcher.call("list_profiles", { launched: "all", tag: "ads" });
    expect(seen).toEqual([{ launched: true }, { launched: false }, { launched: "all" }, { tag: ["ads"], launched: "all" }]);
    const refused = await dispatcher.call("list_profiles", { launched: "yes" });
    expect(text(refused)).toBe('invalid_argument: launched must be true, false or "all"');
    expect(seen).toHaveLength(4);
  });

  it("refuses a filter of the wrong type before the resolver runs", async () => {
    let listed = 0;
    const dispatcher = createToolDispatcher({
      resolve: () => {
        throw new Error("not used");
      },
      list: () => {
        listed += 1;
        return [];
      },
    });
    const cases: [Record<string, unknown>, string][] = [
      [{ search: 3 }, "search must be a string"],
      [{ tag: 3 }, "tag must be a string or an array of strings"],
      [{ tag: ["ads", 2] }, "tag must be a string or an array of strings"],
      [{ status: ["Active"] }, "status must be a string"],
    ];
    for (const [args, message] of cases) {
      const result = await dispatcher.call("list_profiles", args);
      expect(result.isError, JSON.stringify(args)).toBe(true);
      expect(text(result)).toBe(message);
      await expect(dispatcher.run("list_profiles", args)).rejects.toBeInstanceOf(ToolArgumentError);
    }
    expect(listed).toBe(0);
  });

  it("answers an unknown tag or status name with invalid_argument", async () => {
    const dispatcher = createToolDispatcher(labelled());
    const unknownTag = await dispatcher.call("list_profiles", { tag: "nope" });
    expect(unknownTag.isError).toBe(true);
    expect(text(unknownTag)).toMatch(/^invalid_argument: /);
    const unknownStatus = dispatcher.run("list_profiles", { status: "Banned" });
    await expect(unknownStatus).rejects.toBeInstanceOf(ProfileFilterError);
    await expect(unknownStatus).rejects.toBeInstanceOf(ToolArgumentError);
    await expect(unknownStatus).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("per-profile ordering", () => {
  it("runs calls to two profiles at the same time", async () => {
    const log: string[] = [];
    const held = gate();
    const dispatcher = createToolDispatcher(
      resolverFor([
        { id: "a1", name: "Alpha", controller: navigator(log, "A", [held]) },
        { id: "b2", name: "Beta", controller: navigator(log, "B") },
      ]),
    );
    const first = dispatcher.call("navigate", { url: "https://a.test/", profile: "a1" });
    const second = await dispatcher.call("navigate", { url: "https://b.test/", profile: "b2" });
    expect(second.isError).toBeFalsy();
    expect(log).toEqual(["A start https://a.test/", "B start https://b.test/", "B end https://b.test/"]);
    held.open();
    await first;
    expect(log.at(-1)).toBe("A end https://a.test/");
  });

  it("runs calls to one profile in order", async () => {
    const log: string[] = [];
    const held = gate();
    const dispatcher = createToolDispatcher(resolverFor([{ id: "a1", name: "Alpha", controller: navigator(log, "A", [held]) }]));
    const first = dispatcher.call("navigate", { url: "https://1.test/" });
    const second = dispatcher.call("navigate", { url: "https://2.test/", profile: "Alpha" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(log).toEqual(["A start https://1.test/"]);
    held.open();
    await Promise.all([first, second]);
    expect(log).toEqual(["A start https://1.test/", "A end https://1.test/", "A start https://2.test/", "A end https://2.test/"]);
  });

  it("runs the next call after a failed one, and drops an idle chain", async () => {
    const queue = new ProfileQueue();
    const failed = queue.run("a1", { tab: "t1" }, () => Promise.reject(new Error("engine down")));
    const next = queue.run("a1", { tab: "t1" }, () => Promise.resolve("ran"));
    await expect(failed).rejects.toThrowError("engine down");
    await expect(next).resolves.toBe("ran");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(queue.activeLanes).toBe(0);
  });
});
