import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SOLVER_SETTINGS,
  PROVIDER_IDS,
  SOLVABLE_KINDS,
  SOLVER_ENTRIES,
  SOLVER_IDS,
  SOLVER_LABELS,
  SOLVER_KINDS,
  SOLVER_SETTING_RANGES,
  defaultProfileOptions,
  defaultSolverSettings,
  isSolverEntry,
  isSolverMode,
  legacyEntryMode,
  mergeSolverSettings,
  solverEntryKey,
  solverKeyName,
  solvingOnFor,
  type SolverSettings,
} from "../src/index.ts";

const SCHEMA = readFileSync(new URL("../db/app-schema.sql", import.meta.url), "utf8");

function columns(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name);
}

function merged(patch: unknown): SolverSettings {
  const result = mergeSolverSettings(defaultSolverSettings(), patch);
  if (!result.ok) throw new Error(`refused ${result.field}: ${result.message}`);
  return result.settings;
}

function refusal(patch: unknown): { field: string; message: string } {
  const result = mergeSolverSettings(defaultSolverSettings(), patch);
  if (result.ok) throw new Error(`accepted ${JSON.stringify(patch)}`);
  return { field: result.field, message: result.message };
}

function refusedField(patch: unknown): string {
  return refusal(patch).field;
}

function fullChain(enabled = true): { id: string; mode: string; enabled: boolean }[] {
  return SOLVER_ENTRIES.map(({ id, mode }) => ({ id, mode, enabled }));
}

describe("solver settings defaults (spec 2.2, A4, A5)", () => {
  it("starts on, with the ten entries of puzzle mode spec 2.2 in order, proxy tasks on and no paid cap", () => {
    const settings = defaultSolverSettings();
    expect(settings.enabled).toBe(true);
    expect(settings.chain).toEqual([
      { id: "builtin", mode: "puzzle", enabled: true },
      { id: "claude-vision", mode: "puzzle", enabled: true },
      { id: "openai-vision", mode: "puzzle", enabled: true },
      { id: "capsolver", mode: "puzzle", enabled: true },
      { id: "2captcha", mode: "puzzle", enabled: true },
      { id: "anticaptcha", mode: "puzzle", enabled: true },
      { id: "capsolver", mode: "token", enabled: true },
      { id: "capzy", mode: "token", enabled: true },
      { id: "2captcha", mode: "token", enabled: true },
      { id: "anticaptcha", mode: "token", enabled: true },
    ]);
    expect(settings.solveThroughProxy).toBe(true);
    expect(settings.paidSolvesPerDay).toBeNull();
    expect(settings.excludedHosts).toEqual([]);
  });

  it("holds the attempt and timing defaults of 2.2", () => {
    expect(defaultSolverSettings()).toMatchObject({
      attemptsPerSolver: 2,
      attemptsPerCaptcha: 4,
      answerTimeoutSeconds: 120,
      delayMinSeconds: 1.5,
      delayMaxSeconds: 4,
      waitBetweenAttemptsSeconds: 3,
      retryPauseMinutes: 10,
      submitImageCaptchas: true,
    });
  });

  it("turns every kind on, so an unsupported kind logs no-solver", () => {
    expect(Object.keys(DEFAULT_SOLVER_SETTINGS.kinds)).toEqual([...SOLVER_KINDS]);
    expect(Object.values(DEFAULT_SOLVER_SETTINGS.kinds).every(Boolean)).toBe(true);
  });

  it("gives each call its own chain and kinds objects", () => {
    const first = defaultSolverSettings();
    first.chain[0]!.enabled = false;
    first.kinds.turnstile = false;
    expect(defaultSolverSettings().chain[0]!.enabled).toBe(true);
    expect(defaultSolverSettings().kinds.turnstile).toBe(true);
  });

  it("reads the defaults through the validator", () => {
    expect(merged({})).toEqual(defaultSolverSettings());
    expect(merged(defaultSolverSettings())).toEqual(defaultSolverSettings());
  });
});

describe("mergeSolverSettings (R3)", () => {
  const cases: [string, unknown[], unknown[]][] = [
    ["attemptsPerSolver", [1, 5], [0, 6, 2.5]],
    ["attemptsPerCaptcha", [1, 10], [0, 11]],
    ["answerTimeoutSeconds", [30, 300], [29, 301, 60.5]],
    ["delayMaxSeconds", [1.5, 30], [-1, 31]],
    ["waitBetweenAttemptsSeconds", [0, 60, 2.5], [-0.5, 61]],
    ["retryPauseMinutes", [1, 120], [0, 121]],
    ["paidSolvesPerDay", [null, 0, 100000], [-1, 100001, 1.5, "10"]],
  ];
  for (const [field, good, bad] of cases) {
    it(`accepts ${field} in range and names it when out of range`, () => {
      for (const value of good) expect(merged({ [field]: value })[field as keyof SolverSettings]).toBe(value);
      for (const value of bad) expect(refusedField({ [field]: value })).toBe(field);
    });
  }

  it("covers every numeric range with a case", () => {
    const tested = new Set([...cases.map(([field]) => field), "delayMinSeconds"]);
    expect(Object.keys(SOLVER_SETTING_RANGES).every((field) => tested.has(field))).toBe(true);
  });

  it("checks delayMinSeconds against its range and against delayMaxSeconds", () => {
    expect(merged({ delayMinSeconds: 0, delayMaxSeconds: 0 }).delayMinSeconds).toBe(0);
    expect(refusedField({ delayMinSeconds: -1 })).toBe("delayMinSeconds");
    expect(refusedField({ delayMinSeconds: 5 })).toBe("delayMinSeconds");
  });

  it("names a boolean field that is not true or false", () => {
    expect(refusedField({ enabled: "yes" })).toBe("enabled");
    expect(refusedField({ solveThroughProxy: 1 })).toBe("solveThroughProxy");
    expect(refusedField({ submitImageCaptchas: null })).toBe("submitImageCaptchas");
  });

  it("refuses an unknown field and a body that is not an object", () => {
    expect(refusedField({ attempts: 3 })).toBe("attempts");
    expect(refusedField([])).toBe("settings");
    expect(refusedField(null)).toBe("settings");
  });

  it("changes only the kinds a patch names", () => {
    const settings = merged({ kinds: { hcaptcha: false } });
    expect(settings.kinds.hcaptcha).toBe(false);
    expect(settings.kinds.turnstile).toBe(true);
    expect(refusedField({ kinds: { recaptcha: true } })).toBe("kinds.recaptcha");
    expect(refusedField({ kinds: { turnstile: "off" } })).toBe("kinds.turnstile");
    expect(refusedField({ kinds: [] })).toBe("kinds");
  });

  it("takes a chain in any order and refuses entries that are not { id, mode, enabled }", () => {
    const reordered = fullChain().reverse().map((entry) => ({ ...entry, enabled: entry.id !== "capzy" }));
    expect(merged({ chain: reordered }).chain).toEqual(reordered);
    expect(refusedField({ chain: reordered.map((entry) => ({ ...entry, id: "other" })) })).toBe("chain");
    expect(refusedField({ chain: reordered.map((entry) => ({ id: entry.id, enabled: entry.enabled })) })).toBe("chain");
    expect(refusedField({ chain: reordered.map((entry) => ({ id: entry.id, mode: entry.mode })) })).toBe("chain");
  });

  it("drops extra chain entry fields", () => {
    const chain = fullChain().map((entry) => ({ ...entry, note: "x" }));
    expect(merged({ chain }).chain[0]).toEqual({ id: "builtin", mode: "puzzle", enabled: true });
  });

  it("lower-cases and de-duplicates excluded hosts and refuses a URL", () => {
    expect(merged({ excludedHosts: [" Example.COM", "example.com", "shop.example.org"] }).excludedHosts).toEqual([
      "example.com",
      "shop.example.org",
    ]);
    expect(refusedField({ excludedHosts: ["https://example.com/"] })).toBe("excludedHosts");
    expect(refusedField({ excludedHosts: "example.com" })).toBe("excludedHosts");
  });

  it("leaves the current settings unchanged", () => {
    const current = defaultSolverSettings();
    mergeSolverSettings(current, { kinds: { arkose: false }, chain: [...current.chain].reverse() });
    expect(current).toEqual(defaultSolverSettings());
  });
});

describe("chain entry pairs (puzzle mode spec D1, 2.2, 3.3 Settings pairs)", () => {
  it("lists exactly the pairs of the 2.2 table", () => {
    expect(SOLVER_ENTRIES.map(solverEntryKey).sort()).toEqual(
      [
        "builtin:puzzle",
        "claude-vision:puzzle",
        "openai-vision:puzzle",
        "capsolver:puzzle",
        "capsolver:token",
        "2captcha:puzzle",
        "2captcha:token",
        "anticaptcha:puzzle",
        "anticaptcha:token",
        "capzy:token",
      ].sort(),
    );
    expect(new Set(SOLVER_ENTRIES.map((entry) => entry.id))).toEqual(new Set(SOLVER_IDS));
  });

  it("accepts a valid pair and refuses capzy:puzzle and a token entry for Built-in or a vision solver", () => {
    expect(isSolverEntry("capsolver", "puzzle")).toBe(true);
    expect(isSolverEntry("capzy", "token")).toBe(true);
    for (const [id, mode] of [["capzy", "puzzle"], ["builtin", "token"], ["claude-vision", "token"], ["capsolver", "image"], ["other", "token"]]) {
      expect(isSolverEntry(id, mode)).toBe(false);
    }
  });

  it("gives an entry saved before modes puzzle for Built-in and the vision solvers, else token", () => {
    expect(SOLVER_IDS.map((id) => [id, legacyEntryMode(id)])).toEqual([
      ["builtin", "puzzle"],
      ["capsolver", "token"],
      ["capzy", "token"],
      ["2captcha", "token"],
      ["anticaptcha", "token"],
      ["claude-vision", "puzzle"],
      ["openai-vision", "puzzle"],
    ]);
  });

  it("refuses capzy:puzzle and names the pair", () => {
    const result = refusal({ chain: [...fullChain(), { id: "capzy", mode: "puzzle", enabled: true }] });
    expect(result.field).toBe("chain");
    expect(result.message).toContain("capzy:puzzle");
  });

  it("refuses a chain that misses a pair and names the pair", () => {
    const chain = fullChain().filter((entry) => !(entry.id === "2captcha" && entry.mode === "puzzle"));
    const result = refusal({ chain });
    expect(result.field).toBe("chain");
    expect(result.message).toContain("2captcha:puzzle");
    expect(result.message).not.toContain("2captcha:token");
  });

  it("refuses a chain that lists a pair twice and names the pair", () => {
    const result = refusal({ chain: [...fullChain(), { id: "capsolver", mode: "token", enabled: false }] });
    expect(result.field).toBe("chain");
    expect(result.message).toContain("capsolver:token");
  });

  it("refuses the seven-entry chain of an earlier version in a PATCH", () => {
    expect(refusedField({ chain: SOLVER_IDS.map((id) => ({ id, enabled: true })) })).toBe("chain");
  });
});

describe("solver mode and key names (D1, D8)", () => {
  it("defaults every profile to inherit", () => {
    expect(defaultProfileOptions().solverMode).toBe("inherit");
  });

  it("accepts only inherit, on and off", () => {
    for (const mode of ["inherit", "on", "off"]) expect(isSolverMode(mode)).toBe(true);
    for (const mode of ["On", "", null, undefined, 1]) expect(isSolverMode(mode)).toBe(false);
  });

  it("follows the master switch only for inherit", () => {
    expect(solvingOnFor("inherit", { enabled: true })).toBe(true);
    expect(solvingOnFor("inherit", { enabled: false })).toBe(false);
    expect(solvingOnFor("on", { enabled: false })).toBe(true);
    expect(solvingOnFor("off", { enabled: true })).toBe(false);
  });

  it("keeps provider keys under solver-key/", () => {
    expect(solverKeyName("capsolver")).toBe("solver-key/capsolver");
    expect(solverKeyName("2captcha")).toBe("solver-key/2captcha");
    expect(solverKeyName("claude-vision")).toBe("solver-key/claude-vision");
    expect(solverKeyName("openai-vision")).toBe("solver-key/openai-vision");
  });

  it("lists the vision solvers as providers with their labels, and hCaptcha as solvable (vision spec D1)", () => {
    expect(PROVIDER_IDS.slice(-2)).toEqual(["claude-vision", "openai-vision"]);
    expect([SOLVER_LABELS["claude-vision"], SOLVER_LABELS["openai-vision"]]).toEqual(["Claude vision", "OpenAI vision"]);
    expect(SOLVABLE_KINDS).toContain("hcaptcha");
  });
});

describe("solver tables of the app schema (2.9, 3.1)", () => {
  function insertProfile(db: DatabaseSync, id: string): void {
    db.prepare(
      "INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at) " +
        "VALUES (?, 'p', 'd', '/tmp/p', 'a', 'b', 'c', 'e', '2026-12-02T00:00:00Z')",
    ).run(id);
  }

  function insertEvent(db: DatabaseSync, profileId: string): void {
    db.prepare(
      "INSERT INTO solver_events (profile_id, tab_id, at, host, kind, solver_id, attempt, outcome, error_code, duration_ms, cost_cents) " +
        "VALUES (?, 't1', '2026-12-02T10:00:00Z', 'example.com', 'turnstile', 'capsolver', 1, 'solved', NULL, 900, 0.12)",
    ).run(profileId);
  }

  it("loads twice and holds solver_events with its columns and indexes", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(SCHEMA);
    db.exec(SCHEMA);
    expect(columns(db, "solver_events")).toEqual([
      "id", "profile_id", "tab_id", "at", "host", "kind", "solver_id", "attempt", "outcome", "error_code", "duration_ms", "cost_cents", "solver_mode",
    ]);
    const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_solver_%' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
    expect(indexes).toEqual(["idx_solver_events_at", "idx_solver_events_profile"]);
    db.close();
  });

  it("gives profile_options a solver_mode of inherit by default", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(SCHEMA);
    insertProfile(db, "p1");
    db.prepare("INSERT INTO profile_options (profile_id) VALUES ('p1')").run();
    expect(db.prepare("SELECT solver_mode FROM profile_options").get()).toEqual({ solver_mode: "inherit" });
    db.close();
  });

  it("keeps the fractional cost and deletes the events of a profile with the profile", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(SCHEMA);
    insertProfile(db, "p1");
    insertEvent(db, "p1");
    expect(db.prepare("SELECT id, cost_cents FROM solver_events").get()).toEqual({ id: 1, cost_cents: 0.12 });
    db.prepare("DELETE FROM profiles WHERE id = 'p1'").run();
    expect(db.prepare("SELECT COUNT(*) AS n FROM solver_events").get()).toEqual({ n: 0 });
    db.close();
  });
});
