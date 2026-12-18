import { describe, expect, it } from "vitest";
import {
  activeFilterCount,
  clearFilters,
  emptyHomeQuery,
  filterChips,
  HOME_QUERY_KEY,
  loadHomeQuery,
  saveHomeQuery,
  toggleValue,
  toListQuery,
} from "../src/screens/profileFilter.ts";
import { sampleStatuses, sampleTags } from "./fakeClient.ts";

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  };
}

describe("toListQuery", () => {
  it("sends only the sort for the empty query", () => {
    expect(toListQuery(emptyHomeQuery)).toEqual({ sort: "recent" });
  });

  it("maps every filter to its GET /api/profiles parameter", () => {
    const query = toListQuery({
      search: "  shop ",
      groupId: "g-shop",
      running: true,
      hidden: true,
      statuses: ["warming"],
      tags: ["t-ads", "t-aged"],
      formFactor: "mobile",
      countries: ["US", "none"],
      sort: "trust",
    });
    expect(query).toEqual({
      search: "shop",
      group: "g-shop",
      running: true,
      display: "hidden",
      status: ["warming"],
      tag: ["t-ads", "t-aged"],
      formFactor: "mobile",
      country: ["US", "none"],
      sort: "trust",
    });
  });
});

describe("filter state", () => {
  it("counts each value the Filters menu sets", () => {
    expect(activeFilterCount(emptyHomeQuery)).toBe(0);
    expect(
      activeFilterCount({ ...emptyHomeQuery, statuses: ["new"], tags: ["t-ads"], formFactor: "desktop", hidden: true }),
    ).toBe(4);
  });

  it("clears every filter and keeps the search text and the sort", () => {
    const cleared = clearFilters({
      ...emptyHomeQuery,
      search: "wallet",
      sort: "name",
      groupId: "g-shop",
      tags: ["t-ads"],
      running: true,
    });
    expect(cleared).toEqual({ ...emptyHomeQuery, search: "wallet", sort: "name" });
  });

  it("toggles one value of a list", () => {
    expect(toggleValue(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleValue(["a", "b"], "a")).toEqual(["b"]);
  });

  it("names a chip per active value with the status and tag colors, and each chip removes its value", () => {
    const query = { ...emptyHomeQuery, statuses: ["warming"], tags: ["t-ads"], countries: ["none"] };
    const chips = filterChips(query, sampleStatuses().map((status) => ({ ...status, count: 0 })), sampleTags());
    expect(chips.map((chip) => [chip.label, chip.color])).toEqual([
      ["Status: Warming", "#CA8A04"],
      ["Tag: ads", "#2563EB"],
      ["Proxy country: No proxy", null],
    ]);
    expect(chips[1]!.remove(query)).toEqual({ ...query, tags: [] });
  });
});

describe("stored query", () => {
  it("round-trips the query through storage", () => {
    const storage = memoryStorage();
    const query = { ...emptyHomeQuery, search: "shop", tags: ["t-ads"], sort: "created" as const };
    expect(saveHomeQuery(() => storage, query)).toBe(true);
    expect(loadHomeQuery(() => storage)).toEqual(query);
  });

  it("gives the empty query for a missing, broken or unreadable entry", () => {
    expect(loadHomeQuery(() => memoryStorage())).toEqual(emptyHomeQuery);
    expect(loadHomeQuery(() => memoryStorage({ [HOME_QUERY_KEY]: "{not json" }))).toEqual(emptyHomeQuery);
    expect(loadHomeQuery(() => memoryStorage({ [HOME_QUERY_KEY]: "42" }))).toEqual(emptyHomeQuery);
    const blocked = () => {
      throw new Error("SecurityError");
    };
    expect(loadHomeQuery(blocked)).toEqual(emptyHomeQuery);
    expect(saveHomeQuery(blocked, emptyHomeQuery)).toBe(false);
  });

  it("drops a field of the wrong type", () => {
    const storage = memoryStorage({ [HOME_QUERY_KEY]: JSON.stringify({ search: 5, tags: ["t-ads", 3], sort: "loud" }) });
    expect(loadHomeQuery(() => storage)).toEqual({ ...emptyHomeQuery, tags: ["t-ads"] });
  });
});
