import type { A11yNode, Snapshot } from "@antidetect/contracts";
import { describe, expect, it } from "vitest";
import { clickRef, json, keys, launchedOn } from "./support/engine.ts";

const STATE_KEYS = ["checked", "pressed", "disabled", "expanded", "selected"] as const;

function stateFields(entry: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entry).filter(([key]) => (STATE_KEYS as readonly string[]).includes(key)));
}

function treeNodes(node: A11yNode): A11yNode[] {
  return [node, ...node.children.flatMap(treeNodes)];
}

function statesByRef(snapshot: Snapshot): Record<string, Record<string, unknown>> {
  return Object.fromEntries(snapshot.elements.map((element) => [element.ref, stateFields(element)]));
}

describe("snapshot element states on /states", () => {
  it("gives each control its state fields", () => {
    const states = statesByRef(launchedOn("https://example.com/states").snapshot());
    expect(states).toEqual({
      e1: {},
      e2: {},
      e3: {},
      e4: {},
      e5: { checked: true },
      e6: { checked: false },
      e7: { checked: "mixed" },
      e8: { pressed: false },
      e9: { disabled: true },
      e10: { expanded: true },
      e11: { expanded: false },
      e12: { selected: true },
      e13: { selected: false },
    });
  });

  it("gives the tree node and the elements entry of one ref the same state fields", () => {
    const snapshot = launchedOn("https://example.com/states").snapshot();
    const tree = Object.fromEntries(treeNodes(snapshot.tree).map((node) => [node.ref, stateFields(node)]));
    for (const [ref, state] of Object.entries(statesByRef(snapshot))) expect(tree[ref], ref).toEqual(state);
  });

  it("puts the state fields after name and value and before children on a tree node", () => {
    const node = launchedOn("https://example.com/states").snapshot().tree.children.find((child) => child.ref === "e5");
    expect(Object.keys(node ?? {})).toEqual(["ref", "role", "name", "checked", "children"]);
  });

  it("writes no checked word into a value", () => {
    const engine = launchedOn("https://example.com/states");
    clickRef(engine, "e6");
    for (const node of treeNodes(engine.snapshot().tree)) expect(node.value).not.toBe("checked");
    const form = launchedOn("https://example.com/form");
    clickRef(form, "e7");
    const box = form.snapshot().tree.children.find((child) => child.ref === "e7");
    expect(box?.value).toBeUndefined();
    expect(box?.checked).toBe(true);
  });

  it("checks the unchecked box and flips the toggle button on a click", () => {
    const engine = launchedOn("https://example.com/states");
    clickRef(engine, "e6");
    clickRef(engine, "e8");
    let states = statesByRef(engine.snapshot());
    expect(states.e6).toEqual({ checked: true });
    expect(states.e8).toEqual({ pressed: true });
    clickRef(engine, "e8");
    states = statesByRef(engine.snapshot());
    expect(states.e8).toEqual({ pressed: false });
  });

  it("checks the indeterminate box on a click and on Space", () => {
    const engine = launchedOn("https://example.com/states");
    clickRef(engine, "e7");
    expect(statesByRef(engine.snapshot()).e7).toEqual({ checked: true });
    engine.dispatchGesture({ gesture: keys(" ") });
    expect(statesByRef(engine.snapshot()).e7).toEqual({ checked: false });
  });

  it("keeps the indeterminate state through evaluate", async () => {
    const engine = launchedOn("https://example.com/states");
    expect(await json(engine, "document.querySelector('[data-ref=e7]').indeterminate")).toBe(true);
    expect(statesByRef(engine.snapshot()).e7).toEqual({ checked: "mixed" });
    await json(engine, "document.querySelector('[data-ref=e7]').indeterminate = false");
    expect(statesByRef(engine.snapshot()).e7).toEqual({ checked: false });
  });

  it("keeps the label of the chosen option as a select value", () => {
    const node = launchedOn("https://example.com/form").snapshot().tree.children.find((child) => child.ref === "e9");
    expect(node?.value).toBe("Canada");
  });
});
