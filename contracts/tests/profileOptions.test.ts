import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { defaultProfileOptions } from "../src/profileOptions.ts";

describe("defaultProfileOptions", () => {
  it("starts a profile on Latest, with no pinned Chrome major (engine-version-updates D12)", () => {
    expect(defaultProfileOptions().engineMajor).toBeNull();
  });

  it("turns the CDP endpoint off and human input on (automation-port D1)", () => {
    expect(defaultProfileOptions().automation.cdp).toEqual({ enabled: false, humanInput: true });
  });

  it("turns extension automation off (extension-automation D1)", () => {
    expect(defaultProfileOptions().automation.extensions).toBe(false);
  });

  it("turns form fill on (agent-windows-without-frames D6)", () => {
    expect(defaultProfileOptions().formFill).toBe(true);
  });

  it("gives each call its own cdp object", () => {
    const first = defaultProfileOptions();
    first.automation.cdp.enabled = true;
    expect(defaultProfileOptions().automation.cdp.enabled).toBe(false);
  });
});

describe("profile_options", () => {
  it("stores the extension switch off by default (extension-automation 2.2)", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(readFileSync(new URL("../db/app-schema.sql", import.meta.url), "utf8"));
    db.prepare(
      "INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at) " +
        "VALUES ('p1', 'p', 'd', '/tmp/p', 'a', 'b', 'c', 'e', '2026-12-14T00:00:00Z')",
    ).run();
    db.prepare("INSERT INTO profile_options (profile_id) VALUES ('p1')").run();
    expect(db.prepare("SELECT automation_extensions FROM profile_options").get()).toEqual({ automation_extensions: 0 });
    db.close();
  });
});
