// The snapshot tool on the fake /states page returns the element states of
// snapshot-element-states spec 2.2 (R2).

import { beforeEach, describe, expect, it } from "vitest";
import type { Snapshot } from "@antidetect/contracts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createToolDispatcher, type ToolDispatcher } from "../src/index.ts";
import { fakeController, singleResolver } from "./fakeController.ts";

let dispatcher: ToolDispatcher;

async function snapshot(): Promise<Snapshot> {
  const result = await dispatcher.run("snapshot", {});
  const text = (result.content as { text: string }[])[0]?.text ?? "";
  return JSON.parse(text) as Snapshot;
}

function element(snap: Snapshot, ref: string): Record<string, unknown> | undefined {
  return snap.elements.find((candidate) => candidate.ref === ref) as Record<string, unknown> | undefined;
}

beforeEach(async () => {
  const controller = fakeController();
  await controller.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/snapshot-states" });
  dispatcher = createToolDispatcher(singleResolver(controller));
  await dispatcher.run("navigate", { url: "https://app.example.com/states" });
});

describe("the snapshot tool on /states", () => {
  it("returns the state fields in the text result", async () => {
    const snap = await snapshot();
    expect(element(snap, "e5")).toMatchObject({ checked: true });
    expect(element(snap, "e6")).toMatchObject({ checked: false });
    expect(element(snap, "e7")).toMatchObject({ checked: "mixed" });
    expect(element(snap, "e8")).toMatchObject({ pressed: false });
    expect(element(snap, "e8")).not.toHaveProperty("checked");
    expect(element(snap, "e9")).toMatchObject({ disabled: true });
    expect(element(snap, "e3")).not.toHaveProperty("disabled");
    expect(element(snap, "e10")).toMatchObject({ expanded: true });
    expect(element(snap, "e11")).toMatchObject({ expanded: false });
    expect(element(snap, "e12")).toMatchObject({ selected: true });
    expect(element(snap, "e13")).toMatchObject({ selected: false });
    expect(snap.tree.children.find((node) => node.ref === "e7")).toMatchObject({ checked: "mixed" });
  });

  it("shows a click on the unchecked box and on the toggle button in the next snapshot", async () => {
    await dispatcher.run("click", { ref: "e6" });
    await dispatcher.run("click", { ref: "e8" });
    const snap = await snapshot();
    expect(element(snap, "e6")).toMatchObject({ checked: true });
    expect(element(snap, "e8")).toMatchObject({ pressed: true });
  });
});
