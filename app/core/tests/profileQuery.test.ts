// The pure search, filter and sort rules of organisation spec 2.5 (D4), over
// records built by hand. organisationApi.test.ts drives the same rules over HTTP.

import { describe, expect, it } from "vitest";
import { filterAndSort, matchesProfileQuery, parseProfileQuery, type ProfileRecord } from "../src/profileQuery.ts";
import { profileFacets } from "../src/profileFacets.ts";
import type { ProfileSummary } from "../src/profileReadModel.ts";
import { HttpError } from "../src/errors.ts";

function record(id: string, over: Partial<ProfileSummary> = {}, extra: Partial<ProfileRecord> = {}): ProfileRecord {
  const summary: ProfileSummary = {
    id,
    name: id,
    groupId: null,
    groupName: null,
    color: null,
    status: "new",
    tags: [],
    notesPreview: null,
    tileStatus: "idle",
    display: null,
    device: { os: "Windows 11", osShort: "Win 11", chromeVersion: "141", formFactor: "desktop" },
    engine: { mode: "latest", major: 141, behindStable: false, dataVersion: null, snapshot: null },
    proxyState: "unchecked",
    proxyNextAttemptAt: null,
    exitCountry: null,
    proxyLatencyMs: null,
    locale: "en-US",
    trustScore: null,
    lastLaunchedAt: null,
    ephemeral: false,
    cdp: null,
    warmup: null,
    busyOperation: null,
    busyProgress: null,
    team: null,
    ...over,
  };
  return { summary, notes: null, proxyHost: null, createdAt: "2026-11-01T00:00:00.000Z", deletedAt: null, ...extra };
}

const tag = (id: string, name: string) => ({ id, name, color: "#112233" });

function ids(records: ProfileRecord[]): string[] {
  return records.map((entry) => entry.summary.id);
}

function invalidParameter(raw: Record<string, unknown>): string {
  try {
    parseProfileQuery(raw);
  } catch (error) {
    expect(error).toBeInstanceOf(HttpError);
    const http = error as HttpError;
    expect(http.statusCode).toBe(422);
    expect(http.code).toBe("invalid_query");
    return String(http.fields.parameter);
  }
  throw new Error(`parseProfileQuery accepted ${JSON.stringify(raw)}`);
}

describe("parseProfileQuery", () => {
  it("normalises single and repeated keys", () => {
    expect(parseProfileQuery({ tag: "t1", status: ["new", "active"], country: ["de", "none"], running: "true" })).toEqual({
      tag: ["t1"],
      status: ["new", "active"],
      country: ["DE", "none"],
      running: true,
    });
    expect(parseProfileQuery({ search: "  ", sort: "trust", display: "hidden", formFactor: "mobile", group: "none" })).toEqual({
      sort: "trust",
      display: "hidden",
      formFactor: "mobile",
      group: "none",
    });
    expect(parseProfileQuery(undefined)).toEqual({});
  });

  it("refuses an unknown value with invalid_query naming the parameter", () => {
    expect(invalidParameter({ formFactor: "hidden" })).toBe("formFactor");
    expect(invalidParameter({ sort: "oldest" })).toBe("sort");
    expect(invalidParameter({ display: "both" })).toBe("display");
    expect(invalidParameter({ running: "false" })).toBe("running");
    expect(invalidParameter({ country: "DEU" })).toBe("country");
    expect(invalidParameter({ group: ["a", "b"] })).toBe("group");
    expect(invalidParameter({ tag: "" })).toBe("tag");
    expect(invalidParameter({ search: ["a", "b"] })).toBe("search");
  });
});

describe("search", () => {
  const records = [
    record("by-name", { name: "Shopper-US" }),
    record("by-notes", {}, { notes: "Warm up on marketplace\nsecond line" }),
    record("by-tag", { tags: [tag("t1", "Facebook-Ads")] }),
    record("by-proxy", {}, { proxyHost: "gw.residential.example" }),
    record("by-os", { device: { os: "Android 15", osShort: "Android", chromeVersion: "140", formFactor: "mobile" } }),
    record("by-group", { groupId: "g1", groupName: "Clients-EU" }),
    record("by-country", { exitCountry: "BR" }),
    record("two-words", { name: "alpha" }, { notes: "beta" }),
  ];

  it.each([
    ["shopper", "by-name"],
    ["MARKETPLACE", "by-notes"],
    ["facebook", "by-tag"],
    ["residential", "by-proxy"],
    ["android", "by-os"],
    ["clients-eu", "by-group"],
    ["br", "by-country"],
  ])("finds %s in one field only", (search, expected) => {
    expect(ids(filterAndSort(records, { search }, new Map()))).toEqual([expected]);
  });

  it("matches chrome <version>, the form factor, and two words with AND", () => {
    expect(ids(filterAndSort(records, { search: "chrome 140" }, new Map()))).toEqual(["by-os"]);
    expect(ids(filterAndSort(records, { search: "mobile" }, new Map()))).toEqual(["by-os"]);
    expect(ids(filterAndSort(records, { search: "alpha beta" }, new Map()))).toEqual(["two-words"]);
    expect(ids(filterAndSort(records, { search: "alpha shopper" }, new Map()))).toEqual([]);
  });

  it("never matches a trashed profile", () => {
    const trashed = record("gone", { name: "shopper" }, { deletedAt: "2026-11-20T00:00:00.000Z" });
    expect(matchesProfileQuery(trashed, {})).toBe(false);
    expect(matchesProfileQuery(trashed, { search: "shopper" })).toBe(false);
  });
});

describe("filters", () => {
  const records = [
    record("a", { groupId: "g1", tags: [tag("t1", "ads")], status: "new", exitCountry: "DE" }),
    record("b", { tags: [tag("t2", "shop")], status: "active", tileStatus: "running", display: "hidden" }),
    record("c", { tags: [tag("t1", "ads"), tag("t2", "shop")], status: "active", tileStatus: "launching", display: "visible" }),
    record("d", { device: { os: "iOS 18", osShort: "iOS", chromeVersion: "141", formFactor: "mobile" }, exitCountry: "us" }),
  ];
  const run = (raw: Record<string, unknown>) => ids(filterAndSort(records, parseProfileQuery({ ...raw, sort: "name" }), new Map()));

  it("filters by each parameter of 2.5", () => {
    expect(run({ group: "g1" })).toEqual(["a"]);
    expect(run({ group: "none" })).toEqual(["b", "c", "d"]);
    expect(run({ tag: "t1" })).toEqual(["a", "c"]);
    expect(run({ status: "active" })).toEqual(["b", "c"]);
    expect(run({ running: "true" })).toEqual(["b", "c"]);
    expect(run({ display: "hidden" })).toEqual(["b"]);
    expect(run({ display: "visible" })).toEqual(["c"]);
    expect(run({ formFactor: "mobile" })).toEqual(["d"]);
    expect(run({ formFactor: "desktop" })).toEqual(["a", "b", "c"]);
    expect(run({ country: "US" })).toEqual(["d"]);
    expect(run({ country: "none" })).toEqual(["b", "c"]);
    expect(run({ country: ["de", "us"] })).toEqual(["a", "d"]);
  });

  it("unites two tag values and intersects tag with status", () => {
    expect(run({ tag: ["t1", "t2"] })).toEqual(["a", "b", "c"]);
    expect(run({ tag: "t1", status: "active" })).toEqual(["c"]);
    expect(run({ status: ["new", "active"] })).toEqual(["a", "b", "c", "d"]);
  });
});

describe("sorts", () => {
  const records = [
    record("p1", { name: "Bravo", lastLaunchedAt: "2026-11-10T00:00:00.000Z", trustScore: 60, status: "active" }, { createdAt: "2026-11-03T00:00:00.000Z" }),
    record("p2", { name: "alpha", lastLaunchedAt: null, trustScore: null, status: "new" }, { createdAt: "2026-11-01T00:00:00.000Z" }),
    record("p3", { name: "Charlie", lastLaunchedAt: "2026-11-12T00:00:00.000Z", trustScore: 90, status: "custom" }, { createdAt: "2026-11-02T00:00:00.000Z" }),
    record("p4", { name: "Delta", lastLaunchedAt: null, trustScore: 60, status: "new" }, { createdAt: "2026-11-02T00:00:00.000Z" }),
  ];
  const positions = new Map([
    ["new", 0],
    ["active", 2],
    ["custom", 5],
  ]);
  const sorted = (sort: "recent" | "name" | "created" | "status" | "trust") => ids(filterAndSort(records, { sort }, positions));

  it("sorts by each of the five sorts and breaks ties by name", () => {
    expect(sorted("recent")).toEqual(["p3", "p1", "p2", "p4"]);
    expect(sorted("name")).toEqual(["p2", "p1", "p3", "p4"]);
    expect(sorted("created")).toEqual(["p1", "p3", "p4", "p2"]);
    expect(sorted("status")).toEqual(["p2", "p4", "p1", "p3"]);
    expect(sorted("trust")).toEqual(["p3", "p1", "p4", "p2"]);
    expect(ids(filterAndSort(records, {}, positions))).toEqual(sorted("recent"));
  });
});

describe("profileFacets", () => {
  it("counts the live profiles with no filter", () => {
    const records = [
      record("a", { groupId: "g1", tags: [tag("t1", "ads")], status: "new", exitCountry: "de", tileStatus: "running", display: "hidden" }),
      record("b", { groupId: "g1", tags: [tag("t1", "ads"), tag("t2", "shop")], status: "active", tileStatus: "launching", display: "visible" }),
      record("c", { device: { os: "Android 15", osShort: "Android", chromeVersion: "141", formFactor: "mobile" }, exitCountry: "DE" }),
      record("gone", { groupId: "g1" }, { deletedAt: "2026-11-20T00:00:00.000Z" }),
    ];
    expect(profileFacets(records, 1)).toEqual({
      all: 3,
      running: 2,
      hidden: 1,
      trash: 1,
      groups: [{ id: "g1", count: 2 }],
      tags: [
        { id: "t1", count: 2 },
        { id: "t2", count: 1 },
      ],
      statuses: [
        { id: "active", count: 1 },
        { id: "new", count: 2 },
      ],
      countries: [{ code: "DE", count: 2 }],
      formFactors: { desktop: 2, mobile: 1 },
    });
  });
});
