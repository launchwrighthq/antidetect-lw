// The setting newProfileDevice: its stored values, and the device pool of a profile created with no
// device, alone, by "Create several" and by the CSV import.

import { afterEach, describe, expect, it } from "vitest";
import { NEW_PROFILE_DEVICES, type NewProfileDevice } from "@antidetect/contracts";
import { planCreateFromCsv } from "../src/csvBatch.ts";
import { planCreateMany } from "../src/createMany.ts";
import { formFactorOf } from "../src/deviceReadModel.ts";
import { catalogDevices, runItems, startCreateHarness, type CreateHarness } from "./support/createHarness.ts";

const MOBILE_REFUSAL =
  "no complete mobile device in the device list; set New profile device in Settings to another value, or pick a device";

let core: CreateHarness | undefined;

afterEach(async () => {
  await core?.dispose();
  core = undefined;
});

async function mixedCore(): Promise<CreateHarness> {
  core = await startCreateHarness([...catalogDevices("Windows", 4), ...catalogDevices("Android", 4)]);
  return core;
}

async function setKind(harness: CreateHarness, kind: NewProfileDevice): Promise<void> {
  await harness.api.updateSettings({ newProfileDevice: kind });
}

async function formFactorsOf(harness: CreateHarness): Promise<string[]> {
  const profiles = await harness.api.listProfiles();
  const stored = await Promise.all(profiles.map((profile) => harness.ctx.profiles.get(profile.id)));
  return stored.map((profile) => formFactorOf(harness.ctx.deviceDb.getRow(profile!.deviceProfileId)!.config));
}

describe("the setting newProfileDevice", () => {
  it("reads random with no row, saves each value and refuses another with 422 invalid_input", async () => {
    const harness = await mixedCore();
    expect((await harness.api.getSettings()).newProfileDevice).toBe("random");
    for (const kind of NEW_PROFILE_DEVICES) {
      expect((await harness.api.updateSettings({ newProfileDevice: kind })).newProfileDevice).toBe(kind);
      expect(harness.ctx.settings.newProfileDevice()).toBe(kind);
    }
    await expect(harness.api.updateSettings({ newProfileDevice: "tablet" as NewProfileDevice })).rejects.toMatchObject({
      statusCode: 422,
      code: "invalid_input",
      fields: { setting: "newProfileDevice" },
      message: expect.stringContaining("random, random-desktop, random-mobile"),
    });
    expect(harness.ctx.settings.newProfileDevice()).toBe("random-mobile");
  });
});

describe("a profile created with no device", () => {
  it("gets a mobile device with random-mobile and a desktop device with random-desktop", async () => {
    const harness = await mixedCore();
    expect(catalogDevices("Android", 4).length).toBeGreaterThan(0);
    await setKind(harness, "random-mobile");
    for (let index = 0; index < 6; index++) await harness.api.createProfile({ name: `Phone ${index}` });
    expect(new Set(await formFactorsOf(harness))).toEqual(new Set(["mobile"]));

    await setKind(harness, "random-desktop");
    for (let index = 0; index < 6; index++) await harness.api.createProfile({ name: `Desk ${index}` });
    expect((await formFactorsOf(harness)).filter((formFactor) => formFactor === "desktop")).toHaveLength(6);
  });

  it("keeps a picked device of another form factor", async () => {
    const harness = await mixedCore();
    await setKind(harness, "random-mobile");
    const [windows] = catalogDevices("Windows", 1);
    await harness.api.createProfile({ name: "Picked", deviceProfileId: windows!.id });
    expect(await formFactorsOf(harness)).toEqual(["desktop"]);
  });

  it("answers 422 no_device_for_setting with no complete device of the form factor", async () => {
    core = await startCreateHarness(catalogDevices("Windows", 2));
    await setKind(core, "random-mobile");
    await expect(core.api.createProfile({ name: "No phone" })).rejects.toMatchObject({
      statusCode: 422,
      code: "no_device_for_setting",
      fields: { setting: "newProfileDevice" },
      message: MOBILE_REFUSAL,
    });
    await expect(planCreateMany(core.deps(), { count: 2, namePattern: "Phone {n}" })).rejects.toMatchObject({
      statusCode: 422,
      message: MOBILE_REFUSAL,
    });
    expect(await core.api.listProfiles()).toEqual([]);
  });
});

describe("the batch rule random", () => {
  it("deals desktop devices with random-desktop in Create several", async () => {
    const harness = await mixedCore();
    await setKind(harness, "random-desktop");
    await runItems(await planCreateMany(harness.deps(), { count: 8, namePattern: "Desk {n}", device: "Random" }));
    expect(await formFactorsOf(harness)).toEqual(Array(8).fill("desktop"));
  });

  it("deals desktop devices for the rule random of a CSV row and keeps a filter row's filter", async () => {
    const harness = await mixedCore();
    await setKind(harness, "random-desktop");
    // Five random rows: with no setting, a deal of five from four desktops and four phones holds a phone.
    const csv = "name,device\nRow-1,\nRow-2,Random\nRow-3,os=Android\nRow-4,\nRow-5,random\nRow-6,\n";
    const outcomes = await runItems(await planCreateFromCsv(harness.deps(), { csv }));
    expect(outcomes.some((outcome) => outcome instanceof Error)).toBe(false);
    const profiles = await harness.api.listProfiles();
    const byName = new Map<string, string>();
    for (const profile of profiles) {
      const stored = await harness.ctx.profiles.get(profile.id);
      byName.set(profile.name, formFactorOf(harness.ctx.deviceDb.getRow(stored!.deviceProfileId)!.config));
    }
    expect(Object.fromEntries(byName)).toEqual({
      "Row-1": "desktop",
      "Row-2": "desktop",
      "Row-3": "mobile",
      "Row-4": "desktop",
      "Row-5": "desktop",
      "Row-6": "desktop",
    });
  });
});
