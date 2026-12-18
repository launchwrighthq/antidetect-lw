import { describe, expect, it } from "vitest";
import {
  emptySelection,
  pruneSelection,
  selectAll,
  selectedInOrder,
  toggleSelection,
} from "../src/screens/selection.ts";

const shown = ["a", "b", "c", "d", "e", "f", "g"];

describe("selection rules (D13)", () => {
  it("toggles one id and moves the anchor", () => {
    const one = toggleSelection(emptySelection, "b", false, shown);
    expect([...one.ids]).toEqual(["b"]);
    expect(one.anchor).toBe("b");
    const none = toggleSelection(one, "b", false, shown);
    expect(none.ids.size).toBe(0);
  });

  it("selects the range from the anchor to a shift-clicked id in the shown order", () => {
    const start = toggleSelection(emptySelection, "b", false, shown);
    const range = toggleSelection(start, "f", true, shown);
    expect([...range.ids].sort()).toEqual(["b", "c", "d", "e", "f"]);
  });

  it("ranges backwards too", () => {
    const start = toggleSelection(emptySelection, "f", false, shown);
    const range = toggleSelection(start, "c", true, shown);
    expect([...range.ids].sort()).toEqual(["c", "d", "e", "f"]);
  });

  it("toggles alone on a shift-click with no anchor", () => {
    const range = toggleSelection(emptySelection, "d", true, shown);
    expect([...range.ids]).toEqual(["d"]);
  });

  it("toggles alone when the anchor is hidden", () => {
    const start = toggleSelection(emptySelection, "a", false, shown);
    const range = toggleSelection(start, "d", true, ["b", "c", "d"]);
    expect([...range.ids].sort()).toEqual(["a", "d"]);
  });

  it("selects every shown id", () => {
    expect([...selectAll(shown).ids]).toEqual(shown);
  });

  it("drops the ids that the filter hides and a hidden anchor", () => {
    const sel = toggleSelection(selectAll(["a", "b", "c"]), "c", false, shown);
    const pruned = pruneSelection({ ...sel, anchor: "a" }, ["b", "d"]);
    expect([...pruned.ids]).toEqual(["b"]);
    expect(pruned.anchor).toBeNull();
  });

  it("returns the same state when nothing is hidden", () => {
    const sel = selectAll(["a", "b"]);
    expect(pruneSelection(sel, shown)).toBe(sel);
  });

  it("lists the selected items in the shown order", () => {
    const sel = toggleSelection(toggleSelection(emptySelection, "e", false, shown), "b", false, shown);
    const items = shown.map((id) => ({ id }));
    expect(selectedInOrder(sel, items).map((item) => item.id)).toEqual(["b", "e"]);
  });
});
