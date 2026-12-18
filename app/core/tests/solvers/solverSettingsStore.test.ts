// D1, D8, 3.1: a missing solvers row reads as the defaults with solving on,
// the first save writes the whole object, the settings survive a restart, and
// a value outside 2.2 is refused with its field and not written.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SOLVER_SETTINGS, SolverSettingsError } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { SOLVER_SETTINGS_KEY, SolverSettingsStore } from "../../src/solvers/solverSettingsStore.ts";

describe("SolverSettingsStore", () => {
  let dir: string;
  let db: Db;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "solver-settings-"));
    db = openDatabase(join(dir, "app.db"));
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  const storedRow = () => db.prepare("SELECT value FROM settings WHERE key = ?").get(SOLVER_SETTINGS_KEY) as { value: string } | undefined;

  it("reads a fresh database as the defaults with the master switch on, and writes no row", () => {
    const settings = new SolverSettingsStore(db).read();
    expect(settings).toEqual(DEFAULT_SOLVER_SETTINGS);
    expect(settings.enabled).toBe(true);
    expect(settings.paidSolvesPerDay).toBeNull();
    expect(storedRow()).toBeUndefined();
  });

  it("writes the whole object on the first save and reads it back after a restart", () => {
    new SolverSettingsStore(db).update({ attemptsPerSolver: 3, paidSolvesPerDay: 25, excludedHosts: ["Bank.Example"] });
    expect(Object.keys(JSON.parse(storedRow()?.value ?? "{}") as object).sort()).toEqual(Object.keys(DEFAULT_SOLVER_SETTINGS).sort());
    db.close();
    db = openDatabase(join(dir, "app.db"));
    const settings = new SolverSettingsStore(db).read();
    expect(settings).toMatchObject({ attemptsPerSolver: 3, paidSolvesPerDay: 25, excludedHosts: ["bank.example"], enabled: true });
  });

  it("refuses a value outside the 2.2 range with the field name and keeps the stored row", () => {
    const store = new SolverSettingsStore(db);
    store.update({ attemptsPerSolver: 3 });
    const before = storedRow()?.value;
    let thrown: unknown;
    try {
      store.update({ attemptsPerSolver: 9 });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SolverSettingsError);
    expect((thrown as SolverSettingsError).field).toBe("attemptsPerSolver");
    expect(storedRow()?.value).toBe(before);
  });

  it("lists the ten entries of puzzle mode spec 2.2 in order on a fresh database", () => {
    expect(new SolverSettingsStore(db).read().chain).toEqual([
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
  });

  it("throws on a damaged row and names the key", () => {
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(SOLVER_SETTINGS_KEY, JSON.stringify({ attemptsPerSolver: "two" }));
    expect(() => new SolverSettingsStore(db).read()).toThrow(/settings row solvers is damaged at attemptsPerSolver/);
  });
});

describe("SolverSettingsStore stored chain (puzzle mode spec 2.2, 3.3 Stored chain)", () => {
  let db: Db;

  beforeEach(() => {
    db = openDatabase(":memory:");
  });

  afterEach(() => db.close());

  const store = (value: object): string => {
    const text = JSON.stringify(value);
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(SOLVER_SETTINGS_KEY, text);
    return text;
  };
  const storedText = () => (db.prepare("SELECT value FROM settings WHERE key = ?").get(SOLVER_SETTINGS_KEY) as { value: string }).value;

  it("reads the old chain in its order with each puzzle entry right before its service's token entry", () => {
    store({
      enabled: true,
      chain: [
        { id: "builtin", enabled: true },
        { id: "capsolver", enabled: false },
        { id: "capzy", enabled: true },
        { id: "2captcha", enabled: true },
        { id: "anticaptcha", enabled: false },
        { id: "claude-vision", enabled: true },
        { id: "openai-vision", enabled: false },
      ],
    });
    expect(new SolverSettingsStore(db).read().chain).toEqual([
      { id: "builtin", mode: "puzzle", enabled: true },
      { id: "capsolver", mode: "puzzle", enabled: true },
      { id: "capsolver", mode: "token", enabled: false },
      { id: "capzy", mode: "token", enabled: true },
      { id: "2captcha", mode: "puzzle", enabled: true },
      { id: "2captcha", mode: "token", enabled: true },
      { id: "anticaptcha", mode: "puzzle", enabled: true },
      { id: "anticaptcha", mode: "token", enabled: false },
      { id: "claude-vision", mode: "puzzle", enabled: true },
      { id: "openai-vision", mode: "puzzle", enabled: false },
    ]);
  });

  it("appends the other missing entries at the end, on, in the default order", () => {
    store({
      chain: [
        { id: "capzy", enabled: false },
        { id: "builtin", enabled: true },
        { id: "capsolver", enabled: true },
        { id: "2captcha", enabled: true },
        { id: "anticaptcha", enabled: true },
      ],
    });
    expect(new SolverSettingsStore(db).read().chain.map((entry) => `${entry.id}:${entry.mode}:${entry.enabled}`)).toEqual([
      "capzy:token:false",
      "builtin:puzzle:true",
      "capsolver:puzzle:true",
      "capsolver:token:true",
      "2captcha:puzzle:true",
      "2captcha:token:true",
      "anticaptcha:puzzle:true",
      "anticaptcha:token:true",
      "claude-vision:puzzle:true",
      "openai-vision:puzzle:true",
    ]);
  });

  it("puts a puzzle entry with no token entry at the end", () => {
    store({ chain: [{ id: "capsolver", mode: "puzzle", enabled: false }, { id: "builtin", mode: "puzzle", enabled: true }] });
    const keys = new SolverSettingsStore(db).read().chain.map((entry) => `${entry.id}:${entry.mode}`);
    expect(keys.slice(0, 2)).toEqual(["capsolver:puzzle", "builtin:puzzle"]);
    expect(keys.slice(2)).toEqual([
      "claude-vision:puzzle",
      "openai-vision:puzzle",
      "2captcha:puzzle",
      "anticaptcha:puzzle",
      "capsolver:token",
      "capzy:token",
      "2captcha:token",
      "anticaptcha:token",
    ]);
  });

  it("never writes the row on a read, and the first save writes the new shape", () => {
    const before = store({ chain: [{ id: "builtin", enabled: true }, { id: "capsolver", enabled: true }] });
    const settingsStore = new SolverSettingsStore(db);
    settingsStore.read();
    expect(storedText()).toBe(before);
    settingsStore.update({ attemptsPerSolver: 3 });
    const saved = JSON.parse(storedText()) as { chain: { id: string; mode: string }[] };
    expect(saved.chain.slice(0, 3)).toEqual([
      { id: "builtin", mode: "puzzle", enabled: true },
      { id: "capsolver", mode: "puzzle", enabled: true },
      { id: "capsolver", mode: "token", enabled: true },
    ]);
    expect(saved.chain).toHaveLength(10);
  });

  it("refuses a stored entry with a pair outside the table, naming the pair", () => {
    store({ chain: [{ id: "capzy", mode: "puzzle", enabled: true }] });
    expect(() => new SolverSettingsStore(db).read()).toThrow(/capzy:puzzle/);
  });
});
