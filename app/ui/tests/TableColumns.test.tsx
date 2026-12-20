// The layout model of the home table: the saved value, the splitter keys and the least width of a
// saved table.

import { beforeEach, describe, expect, it } from "vitest";
import {
  loadTableLayout,
  parseTableLayout,
  pressColumnKey,
  resetColumn,
  resizeColumn,
  saveTableLayout,
  showColumn,
  TABLE_COLUMNS_KEY,
  tableWidth,
} from "../src/screens/tableColumns.ts";

beforeEach(() => window.localStorage.clear());

describe("table layout model", () => {
  it("reads no value, a damaged value and a value of the wrong shape as no saved layout", () => {
    expect(parseTableLayout(null)).toBeNull();
    for (const text of ["{", "null", "7", "[]", '{"widths":[],"hidden":[]}', '{"widths":{}}', '{"hidden":[]}']) {
      expect(parseTableLayout(text)).toBeNull();
    }
  });

  it("drops a bad entry of a sound value and raises a width below its least", () => {
    const text = JSON.stringify({ widths: { name: 90, proxy: 120.4, trust: "wide", extra: 300 }, hidden: ["device", "name", "x"] });
    expect(parseTableLayout(text)).toEqual({ widths: { name: 160, proxy: 120 }, hidden: ["device"] });
  });

  it("saves a layout, and removes the saved value on null", () => {
    const layout = showColumn(resizeColumn(null, "group", 130), "trust", false);
    saveTableLayout(layout);
    expect(loadTableLayout()).toEqual({ widths: { group: 130 }, hidden: ["trust"] });
    saveTableLayout(null);
    expect(window.localStorage.getItem(TABLE_COLUMNS_KEY)).toBeNull();
    expect(loadTableLayout()).toBeNull();
  });

  it("reads the default table when the storage throws", () => {
    const broken = () => {
      throw new Error("no storage");
    };
    expect(loadTableLayout(broken)).toBeNull();
    expect(saveTableLayout(null, broken)).toBe(false);
  });

  it("steps by 16 px on Left and Right, never below the least width", () => {
    expect(pressColumnKey("device", 140, "ArrowRight")).toBe(156);
    expect(pressColumnKey("device", 90, "ArrowLeft")).toBe(80);
    expect(pressColumnKey("device", 300, "Home")).toBe(80);
    expect(pressColumnKey("device", 300, "Enter")).toBe("default");
    expect(pressColumnKey("device", 300, "End")).toBeNull();
  });

  it("keeps the other widths and the column choice on a reset of one width", () => {
    const layout = showColumn(resizeColumn(resizeColumn(null, "state", 120), "locale", 70), "group", false);
    expect(resetColumn(layout, "state")).toEqual({ widths: { locale: 70 }, hidden: ["group"] });
  });

  it("sums the shown columns for the least width of a saved table", () => {
    expect(tableWidth({ widths: {}, hidden: [] })).toBe(884);
    expect(tableWidth({ widths: { name: 300 }, hidden: ["device", "trust"] })).toBe(884 - 160 + 300 - 140 - 56);
  });
});
