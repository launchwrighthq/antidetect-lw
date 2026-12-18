// The merge rules of extension-settings spec 2.5 and the write check of 2.6.

import { describe, expect, it } from "vitest";
import { effectiveSettings, settingsProblems } from "../src/managedSettings.ts";

const SCHEMA = {
  type: "object",
  properties: {
    disableInstallHelp: { type: "boolean" },
    name: { type: "string" },
    ratio: { type: "number" },
    count: { type: "integer" },
    list: { type: "array", items: { type: "string" } },
    nested: { type: "object", properties: { a: { type: "string" } } },
    linked: { $ref: "Other" },
  },
};

describe("effectiveSettings (2.5)", () => {
  it("takes the defaults when the user has no values", () => {
    expect(effectiveSettings({ disableInstallHelp: true }, null)).toEqual({ disableInstallHelp: true });
  });

  it("puts each user key on top of the default of the same key", () => {
    expect(effectiveSettings({ disableInstallHelp: true, name: "a" }, { disableInstallHelp: false })).toEqual({
      disableInstallHelp: false,
      name: "a",
    });
  });

  it("removes a key whose user value is null", () => {
    expect(effectiveSettings({ disableInstallHelp: true, name: "a" }, { disableInstallHelp: null })).toEqual({ name: "a" });
  });

  it("works with no defaults entry", () => {
    expect(effectiveSettings(undefined, { name: "b" })).toEqual({ name: "b" });
  });
});

describe("settingsProblems (2.6)", () => {
  it("passes a value of each JSON type and a null", () => {
    expect(
      settingsProblems(SCHEMA, {
        disableInstallHelp: true,
        name: "x",
        ratio: 0.5,
        count: 3,
        list: ["a"],
        nested: { a: "b" },
        linked: 7,
      }),
    ).toEqual([]);
    expect(settingsProblems(SCHEMA, { disableInstallHelp: null })).toEqual([]);
  });

  it("refuses an unknown key and names it", () => {
    expect(settingsProblems(SCHEMA, { other: 1 })).toEqual(['key "other" is not a property of the managed schema']);
  });

  it("refuses a value of the wrong type and names the expected type", () => {
    expect(
      settingsProblems(SCHEMA, {
        disableInstallHelp: "yes",
        name: 1,
        ratio: "1",
        count: 1.5,
        list: {},
        nested: [],
      }),
    ).toEqual([
      'key "disableInstallHelp" takes a value of type boolean',
      'key "name" takes a value of type string',
      'key "ratio" takes a value of type number',
      'key "count" takes a value of type integer',
      'key "list" takes a value of type array',
      'key "nested" takes a value of type object',
    ]);
  });

  it("refuses every key of a schema with no properties", () => {
    expect(settingsProblems({ type: "object" }, { a: 1 })).toEqual(['key "a" is not a property of the managed schema']);
  });
});
