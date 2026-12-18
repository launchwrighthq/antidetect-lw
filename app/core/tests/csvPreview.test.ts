// The CSV preview of bulk-actions spec 2.9 and 2.12 (D8, D16, D18) over real
// stores. The preview writes nothing and never echoes a proxy line.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { previewCsv } from "../src/csvBatch.ts";
import { catalogDevices, startCreateHarness, stubOrganisation, type CreateHarness } from "./support/createHarness.ts";

describe("CSV preview", () => {
  let core: CreateHarness;

  beforeEach(async () => {
    core = await startCreateHarness();
  });

  afterEach(async () => {
    await core.dispose();
  });

  function codes(issues: Array<{ code: string }>): string[] {
    return issues.map((issue) => issue.code);
  }

  it("gives two row errors and one warning for an unknown locale, a bad proxy line and a duplicate name, and writes no row", async () => {
    await core.api.createProfile({ name: "Shop A" });
    const groupsBefore = await core.api.listGroups();
    const csv = [
      "name,group,proxy,locale",
      "Shop A,New Group,,en-US",
      "Shop B,New Group,,xx-XX",
      "Shop C,,previewuser:previewpass@not a host,en-US",
      "Shop D,,socks5://u4:pw4@203.0.113.4:1080,de-de",
    ].join("\n");

    const preview = await previewCsv(core.deps(), { csv });

    expect(preview.rows.map((row) => [row.row, codes(row.errors), codes(row.warnings)])).toEqual([
      [2, [], ["duplicate_name"]],
      [3, ["unknown_locale"], []],
      [4, ["invalid_proxy_line"], []],
      [5, [], []],
    ]);
    expect(preview.counts).toEqual({ rows: 4, valid: 2, invalid: 2, warnings: 1 });
    expect(preview.rows[0]!.group).toEqual({ name: "New Group", isNew: true });
    expect(preview.rows[3]).toMatchObject({ locale: "de-DE", proxy: "SOCKS5 203.0.113.4:1080" });
    expect(preview.rows[3]!.device).toMatchObject({ id: null, filter: "Random", matches: 8, shortfalls: [] });
    expect(JSON.stringify(preview)).not.toMatch(/previewuser|previewpass|pw4|u4:/);
    expect((await core.api.listProfiles()).map((profile) => profile.name)).toEqual(["Shop A"]);
    expect(await core.api.listGroups()).toEqual(groupsBefore);
  });

  it("warns on a name that an earlier row holds, once", async () => {
    const preview = await previewCsv(core.deps(), { csv: "name\nTwin\nTwin\n" });
    expect(preview.rows.map((row) => codes(row.warnings))).toEqual([[], ["duplicate_name"]]);
    expect(preview.rows[1]!.warnings[0]!.message).toContain("row 2");
  });

  it("warns shared_exit on two rows with one proxy endpoint", async () => {
    const csv = "name,proxy\nOne,203.0.113.8:8000:u1:p1\nTwo,http://u2:p2@203.0.113.8:8000\nThree,203.0.113.9:8000\n";
    const preview = await previewCsv(core.deps(), { csv });
    expect(preview.rows.map((row) => codes(row.warnings))).toEqual([["shared_exit"], ["shared_exit"], []]);
    expect(preview.rows[0]!.warnings[0]!.message).toContain("row 3");
  });

  it("names the owner of each sibling column while the sibling is absent (D16)", async () => {
    const csv = "name,tags,start_pages,cookies_file\nT,shop|us,,\nS,,https://example.com,\nC,,,/tmp/cookies.json\n";
    const preview = await previewCsv(core.deps(), { csv });

    expect(preview.rows.map((row) => row.errors.map((error) => [error.column, error.code]))).toEqual([
      [["tags", "needs_profile_organisation"]],
      [["start_pages", "needs_profile_organisation"]],
      [["cookies_file", "needs_cookie_import"]],
    ]);
    expect(preview.rows[0]!.errors[0]!.message).toContain("profile organisation");
    expect(preview.rows[2]!.errors[0]!.message).toContain("cookie import");

    const withSiblings = await previewCsv(core.deps({ organisation: stubOrganisation(), cookies: { importCookiesFile: async () => {} } }), { csv });
    expect(withSiblings.rows.every((row) => row.errors.length === 0)).toBe(true);
  });

  it("reads the device column as an id, a filter or Random, with its errors", async () => {
    const [device] = catalogDevices("Windows", 1);
    const csv = `name,device\nA,${device!.id}\nB,os=Windows\nC,no-such-device\nD,os=Plan9\nE,colour=red\n`;
    const preview = await previewCsv(core.deps(), { csv });

    expect(preview.rows[0]!.device).toMatchObject({ id: device!.id, filter: null, shortfalls: [] });
    expect(preview.rows[1]!.device).toEqual({ id: null, label: null, filter: "os=Windows", matches: 8, shortfalls: [] });
    expect(preview.rows.slice(2).map((row) => codes(row.errors))).toEqual([["unknown_device"], ["no_device_matches"], ["invalid_device_rule"]]);
  });

  it("refuses a body with no csv string as invalid_params", async () => {
    await expect(previewCsv(core.deps(), { text: "name\nA" })).rejects.toMatchObject({ statusCode: 422, code: "invalid_params" });
  });
});
