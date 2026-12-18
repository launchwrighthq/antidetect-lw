// The profile_options store: the CDP switch (automation-port D1, R3), where an old
// row reads the switch off with human input on, and the start_pages column
// (organisation spec 2.2, 3.1), a JSON array with NULL as no start page, and
// the solver_mode column (captcha-solvers D8), inherit for an old row, and the
// form_fill column (agent-windows-without-frames D5, D6), on for an old row,
// and the automation_extensions column (extension-automation D1), off for an old row.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultProfileOptions, type ProfileOptions } from "@antidetect/contracts";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { ProfileOptionsStore } from "../src/profileOptionsStore.ts";

const PAGES = ["https://start-one.example/", "https://start-two.example/path?q=1"];

let dir: string;
let db: Db;

async function newProfileId(): Promise<string> {
  const profiles = new SqliteProfileStore({ db, dataRoot: dir });
  return (await profiles.create({ name: "Start pages", deviceProfileId: "dev-desktop" })).id;
}

function startPagesColumn(profileId: string): unknown {
  const row = db.prepare("SELECT start_pages FROM profile_options WHERE profile_id = ?").get(profileId) as {
    start_pages: unknown;
  };
  return row.start_pages;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-options-"));
  const path = join(dir, "app.db");
  const old = new Database(path);
  old.exec(
    "CREATE TABLE profile_options (profile_id TEXT PRIMARY KEY, google_services INTEGER NOT NULL DEFAULT 0);" +
      "INSERT INTO profile_options (profile_id) VALUES ('p1');",
  );
  old.close();
  db = openDatabase(path);
});

afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("ProfileOptionsStore cdp", () => {
  it("reads a row saved before the cdp columns as off, with human input on", () => {
    expect(new ProfileOptionsStore(db).get("p1").automation.cdp).toEqual({ enabled: false, humanInput: true });
  });

  it("reads a profile with no row as off, with human input on", () => {
    expect(new ProfileOptionsStore(db).get("none").automation.cdp).toEqual({ enabled: false, humanInput: true });
  });

  it("saves the switch on and human input off, and reads both back", () => {
    const store = new ProfileOptionsStore(db);
    const options = defaultProfileOptions();
    const saved = store.set("p1", {
      ...options,
      automation: { ...options.automation, cdp: { enabled: true, humanInput: false } },
    });
    expect(saved.automation.cdp).toEqual({ enabled: true, humanInput: false });
    expect(store.get("p1").automation.cdp).toEqual({ enabled: true, humanInput: false });
  });

  it("saves automation posted with no cdp as off", () => {
    const store = new ProfileOptionsStore(db);
    const options = defaultProfileOptions();
    const { cdp: _cdp, ...oldAutomation } = options.automation;
    const posted = { ...options, automation: oldAutomation } as unknown as ProfileOptions;
    expect(store.set("p1", posted).automation.cdp).toEqual({ enabled: false, humanInput: true });
  });
});

describe("ProfileOptionsStore start pages", () => {
  it("round-trips the start pages through a reopen of the database", async () => {
    const id = await newProfileId();
    expect(new ProfileOptionsStore(db).set(id, { ...defaultProfileOptions(), startPages: PAGES }).startPages).toEqual(
      PAGES,
    );
    expect(startPagesColumn(id)).toBe(JSON.stringify(PAGES));
    db.close();
    db = openDatabase(join(dir, "app.db"));
    expect(new ProfileOptionsStore(db).get(id).startPages).toEqual(PAGES);
  });

  it("stores no start page as NULL and reads NULL and a missing row as an empty list", async () => {
    const id = await newProfileId();
    const store = new ProfileOptionsStore(db);
    expect(store.get(id).startPages).toEqual([]);
    store.set(id, { ...defaultProfileOptions(), startPages: PAGES });
    expect(store.set(id, { ...defaultProfileOptions(), startPages: [] }).startPages).toEqual([]);
    expect(startPagesColumn(id)).toBeNull();
  });

  it("refuses to read a damaged start_pages value", async () => {
    const id = await newProfileId();
    const store = new ProfileOptionsStore(db);
    store.set(id, defaultProfileOptions());
    db.prepare("UPDATE profile_options SET start_pages = ? WHERE profile_id = ?").run('{"url":1}', id);
    expect(() => store.get(id)).toThrow(/not a JSON array of strings/);
  });
});

describe("ProfileOptionsStore solver mode (captcha-solvers D8, 2.9)", () => {
  function solverModeColumn(profileId: string): unknown {
    const row = db.prepare("SELECT solver_mode FROM profile_options WHERE profile_id = ?").get(profileId) as {
      solver_mode: unknown;
    };
    return row.solver_mode;
  }

  it("reads a row saved before the column, and a profile with no row, as inherit", () => {
    expect(solverModeColumn("p1")).toBe("inherit");
    expect(new ProfileOptionsStore(db).get("p1").solverMode).toBe("inherit");
    expect(new ProfileOptionsStore(db).get("none").solverMode).toBe("inherit");
  });

  it("round-trips on and off through a reopen of the database", async () => {
    const id = await newProfileId();
    const store = new ProfileOptionsStore(db);
    expect(store.set(id, { ...defaultProfileOptions(), solverMode: "off" }).solverMode).toBe("off");
    expect(solverModeColumn(id)).toBe("off");
    store.set(id, { ...defaultProfileOptions(), solverMode: "on" });
    db.close();
    db = openDatabase(join(dir, "app.db"));
    expect(new ProfileOptionsStore(db).get(id).solverMode).toBe("on");
  });

  it("saves options posted with no solverMode as inherit", async () => {
    const id = await newProfileId();
    const { solverMode: _mode, ...older } = defaultProfileOptions();
    expect(new ProfileOptionsStore(db).set(id, older as ProfileOptions).solverMode).toBe("inherit");
  });

  it("refuses a solverMode other than inherit, on or off, and keeps the stored one", async () => {
    const id = await newProfileId();
    const store = new ProfileOptionsStore(db);
    store.set(id, { ...defaultProfileOptions(), solverMode: "off" });
    const posted = { ...defaultProfileOptions(), solverMode: "always" } as unknown as ProfileOptions;
    expect(() => store.set(id, posted)).toThrow(expect.objectContaining({ statusCode: 422, code: "invalid_solver_mode" }));
    expect(store.get(id).solverMode).toBe("off");
  });

  it("refuses to read a damaged solver_mode value", async () => {
    const id = await newProfileId();
    const store = new ProfileOptionsStore(db);
    store.set(id, defaultProfileOptions());
    db.prepare("UPDATE profile_options SET solver_mode = 'maybe' WHERE profile_id = ?").run(id);
    expect(() => store.get(id)).toThrow('is "maybe", not inherit, on or off');
  });
});

describe("ProfileOptionsStore form fill (agent-windows-without-frames 2.5)", () => {
  function formFillColumn(profileId: string): unknown {
    const row = db.prepare("SELECT form_fill FROM profile_options WHERE profile_id = ?").get(profileId) as {
      form_fill: unknown;
    };
    return row.form_fill;
  }

  it("reads a row saved before the column, and a profile with no row, as on", () => {
    expect(formFillColumn("p1")).toBe(1);
    expect(new ProfileOptionsStore(db).get("p1").formFill).toBe(true);
    expect(new ProfileOptionsStore(db).get("none").formFill).toBe(true);
  });

  it("round-trips off through a reopen of the database, then on", async () => {
    const id = await newProfileId();
    const store = new ProfileOptionsStore(db);
    expect(store.set(id, { ...defaultProfileOptions(), formFill: false }).formFill).toBe(false);
    expect(formFillColumn(id)).toBe(0);
    db.close();
    db = openDatabase(join(dir, "app.db"));
    const reopened = new ProfileOptionsStore(db);
    expect(reopened.get(id).formFill).toBe(false);
    expect(reopened.set(id, defaultProfileOptions()).formFill).toBe(true);
  });

  it("saves options posted with no formFill as on", async () => {
    const id = await newProfileId();
    const { formFill: _formFill, ...older } = defaultProfileOptions();
    expect(new ProfileOptionsStore(db).set(id, older as ProfileOptions).formFill).toBe(true);
  });

  it("refuses a formFill that is no boolean and keeps the stored value", async () => {
    const id = await newProfileId();
    const store = new ProfileOptionsStore(db);
    store.set(id, { ...defaultProfileOptions(), formFill: false });
    const text = { ...defaultProfileOptions(), formFill: "on" } as unknown as ProfileOptions;
    expect(() => store.set(id, text)).toThrow(/formFill "on" is not true or false/);
    expect(store.get(id).formFill).toBe(false);
  });
});

describe("ProfileOptionsStore extension automation (extension-automation D1)", () => {
  function extensionsColumn(profileId: string): unknown {
    const row = db.prepare("SELECT automation_extensions FROM profile_options WHERE profile_id = ?").get(profileId) as {
      automation_extensions: unknown;
    };
    return row.automation_extensions;
  }

  it("reads a row saved before the column, a profile with no row and a new profile as off", async () => {
    expect(extensionsColumn("p1")).toBe(0);
    expect(new ProfileOptionsStore(db).get("p1").automation.extensions).toBe(false);
    expect(new ProfileOptionsStore(db).get("none").automation.extensions).toBe(false);
    const id = await newProfileId();
    expect(new ProfileOptionsStore(db).set(id, defaultProfileOptions()).automation.extensions).toBe(false);
  });

  it("round-trips on through a reopen of the database, then off", async () => {
    const id = await newProfileId();
    const on = defaultProfileOptions();
    on.automation.extensions = true;
    expect(new ProfileOptionsStore(db).set(id, on).automation.extensions).toBe(true);
    expect(extensionsColumn(id)).toBe(1);
    db.close();
    db = openDatabase(join(dir, "app.db"));
    const reopened = new ProfileOptionsStore(db);
    expect(reopened.get(id).automation.extensions).toBe(true);
    expect(reopened.set(id, defaultProfileOptions()).automation.extensions).toBe(false);
  });

  it("saves automation posted with no extensions as off", async () => {
    const id = await newProfileId();
    const options = defaultProfileOptions();
    const { extensions: _extensions, ...older } = options.automation;
    const saved = new ProfileOptionsStore(db).set(id, { ...options, automation: older } as ProfileOptions);
    expect(saved.automation.extensions).toBe(false);
  });

  it("refuses an extensions value that is no boolean with invalid_automation_extensions", async () => {
    const id = await newProfileId();
    const store = new ProfileOptionsStore(db);
    const options = defaultProfileOptions();
    const text = { ...options, automation: { ...options.automation, extensions: "yes" } } as unknown as ProfileOptions;
    expect(() => store.set(id, text)).toThrow(expect.objectContaining({ code: "invalid_automation_extensions" }));
  });
});
