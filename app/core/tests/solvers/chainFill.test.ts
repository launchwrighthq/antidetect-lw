// Vision captcha solver spec D1 and D7 (core part), with the puzzle mode spec
// 2.2 fill: a stored chain with no modes loads with a puzzle entry before each
// token entry of its service and the vision entries at the end, a PATCH with no
// modes is refused, the view lists the vision rows, and a Test with no balance
// answers balance null and keeps no balance.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SolverSettingsError, type SolverBalance } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain } from "@antidetect/proxy";
import { ProviderError } from "../../src/solvers/providers/providerErrors.ts";
import { SolverEventsStore } from "../../src/solvers/solverEventsStore.ts";
import { SolverKeys } from "../../src/solvers/solverKeys.ts";
import { createSolverService, type ProviderLink } from "../../src/solvers/solverService.ts";
import { SOLVER_SETTINGS_KEY, SolverSettingsStore } from "../../src/solvers/solverSettingsStore.ts";
import { fakeSolver, instantClock } from "./chainFixtures.ts";

const OLD_CHAIN = [
  { id: "builtin", enabled: true },
  { id: "capzy", enabled: false },
  { id: "capsolver", enabled: true },
  { id: "2captcha", enabled: true },
  { id: "anticaptcha", enabled: false },
];
const FAKE_KEY = "sk-ant-fake-0000000000000000"; // fake key: publish-audit: allow, gitleaks:allow

let db: Db;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => db.close());

function storeOldRow(): void {
  const row = { enabled: true, chain: OLD_CHAIN, attemptsPerSolver: 3 };
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(SOLVER_SETTINGS_KEY, JSON.stringify(row));
}

describe("chain fill at load (3.3 Chain fill, puzzle mode 3.3 Stored chain)", () => {
  it("puts each puzzle entry before its token entry and appends the vision entries, all enabled", () => {
    storeOldRow();
    const settings = new SolverSettingsStore(db).read();
    expect(settings.chain).toEqual([
      { id: "builtin", mode: "puzzle", enabled: true },
      { id: "capzy", mode: "token", enabled: false },
      { id: "capsolver", mode: "puzzle", enabled: true },
      { id: "capsolver", mode: "token", enabled: true },
      { id: "2captcha", mode: "puzzle", enabled: true },
      { id: "2captcha", mode: "token", enabled: true },
      { id: "anticaptcha", mode: "puzzle", enabled: true },
      { id: "anticaptcha", mode: "token", enabled: false },
      { id: "claude-vision", mode: "puzzle", enabled: true },
      { id: "openai-vision", mode: "puzzle", enabled: true },
    ]);
    expect(settings.attemptsPerSolver).toBe(3);
  });

  it("keeps a stored chain that already lists every entry as it is", () => {
    const store = new SolverSettingsStore(db);
    const chain = [...store.read().chain].reverse().map((entry) => ({ ...entry, enabled: entry.id !== "claude-vision" }));
    store.update({ chain });
    expect(new SolverSettingsStore(db).read().chain).toEqual(chain);
  });

  it("refuses a PATCH whose chain has no modes, and writes nothing", () => {
    storeOldRow();
    const store = new SolverSettingsStore(db);
    expect(() => store.update({ chain: OLD_CHAIN })).toThrow(SolverSettingsError);
    const stored = JSON.parse((db.prepare("SELECT value FROM settings WHERE key = ?").get(SOLVER_SETTINGS_KEY) as { value: string }).value) as { chain: unknown[] };
    expect(stored.chain).toEqual(OLD_CHAIN);
  });
});

describe("vision rows in the solver service (D1, D7)", () => {
  function visionLink(id: "claude-vision" | "openai-vision", testBalance: () => Promise<SolverBalance | null>): ProviderLink {
    return Object.assign(fakeSolver(id, [{ outcome: "solved" }], { kinds: ["hcaptcha"] }), { testBalance, unavailableCode: () => null });
  }

  function serviceWith(claude: () => Promise<SolverBalance | null>) {
    const keys = new SolverKeys(createInMemoryKeychain());
    const service = createSolverService({
      settings: new SolverSettingsStore(db),
      keys,
      events: new SolverEventsStore(db),
      builtin: fakeSolver("builtin", [{ outcome: "solved" }]),
      providers: [visionLink("claude-vision", claude), visionLink("openai-vision", async () => null)],
      detect: async () => [],
      sessions: { get: () => undefined },
      lane: (_profileId, _tabId, task) => task(),
      modeOf: () => "inherit",
      clock: instantClock(),
      log: { info: () => undefined, warn: () => undefined },
    });
    return { service, keys };
  }

  it("lists Claude vision and OpenAI vision after the old chain, enabled, paid, with kind hcaptcha", async () => {
    storeOldRow();
    const { service } = serviceWith(async () => null);
    const view = await service.view();
    expect(view.solvers.slice(-2)).toEqual([
      { id: "claude-vision", mode: "puzzle", label: "Claude vision", paid: true, kinds: ["hcaptcha"], enabled: true, keySet: false, lastBalance: null, unavailable: null },
      { id: "openai-vision", mode: "puzzle", label: "OpenAI vision", paid: true, kinds: ["hcaptcha"], enabled: true, keySet: false, lastBalance: null, unavailable: null },
    ]);
  });

  it("answers a Test with no balance as ok with balance null, and keeps no balance", async () => {
    const { service, keys } = serviceWith(async () => null);
    await service.setKey("claude-vision", FAKE_KEY);
    expect(await service.testProvider("claude-vision")).toEqual({ ok: true, balance: null });
    const view = await service.view();
    const row = view.solvers.find((solver) => solver.id === "claude-vision");
    expect(row).toMatchObject({ keySet: true, lastBalance: null });
    expect(JSON.stringify(view)).not.toContain(FAKE_KEY);
    expect(await keys.get("claude-vision")).toBe(FAKE_KEY);
  });

  it("maps a refused key to ok false with the vendor code", async () => {
    const { service } = serviceWith(async () => {
      throw new ProviderError("ERROR_KEY_DENIED_ACCESS", "Claude vision refused the key (HTTP 401)");
    });
    expect(await service.testProvider("claude-vision")).toEqual({
      ok: false,
      errorCode: "ERROR_KEY_DENIED_ACCESS",
      message: "Claude vision refused the key (HTTP 401)",
    });
  });
});
