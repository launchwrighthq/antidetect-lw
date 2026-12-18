// The solver routes of captcha-solvers spec 2.12 (R3, D8, D10) over app.inject.
// A small solver service holds the settings in memory through the contract
// validator and the keys in a real file keychain, so the tests read what the
// routes write: a 400 per numeric field, write-only keys under solver-key/, the
// provider test and the events query.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import {
  PROVIDER_IDS,
  SOLVER_LABELS,
  SOLVER_SETTING_RANGES,
  SolverSettingsError,
  defaultSolverSettings,
  mergeSolverSettings,
  solverKeyName,
  type SolverEventsResponse,
  type SolverSettings,
  type SolverTestResponse,
  type SolversResponse,
} from "@antidetect/contracts";
import { openFileKeychain, type KeychainStore } from "@antidetect/proxy";
import { CoreApi, buildHttpApi, type CoreContext } from "../src/index.ts";
import type { SolverService } from "../src/solvers/types.ts";

const KEY = "fake-capsolver-key-0123456789";
const EVENTS: SolverEventsResponse = {
  events: [],
  today: { solved: 7, failed: 1, paid: 5, costCents: 1, paidCap: null },
};

interface Recorded {
  events: Array<{ limit: number; profileId?: string }>;
  tests: string[];
}

function solverService(keychain: KeychainStore, recorded: Recorded): SolverService {
  let settings: SolverSettings = defaultSolverSettings();
  const keyState = () =>
    Promise.all(PROVIDER_IDS.map(async (id) => ({ id, set: Boolean(await keychain.get(solverKeyName(id))) })));
  return {
    getSettings: () => settings,
    updateSettings(patch) {
      const merged = mergeSolverSettings(settings, patch);
      if (!merged.ok) throw new SolverSettingsError(merged.field, merged.message);
      settings = merged.settings;
      return settings;
    },
    async view(): Promise<SolversResponse> {
      const keys = await keyState();
      const solvers = settings.chain.map(({ id, mode, enabled }) => ({
        id,
        mode,
        label: SOLVER_LABELS[id],
        paid: id !== "builtin",
        kinds: [],
        enabled,
        keySet: keys.find((key) => key.id === id)?.set ?? false,
        lastBalance: null,
        unavailable: null,
      }));
      return { settings, solvers, noEndpointProfileIds: [] };
    },
    state: async () => [],
    solveNow: async () => ({ outcome: "gone", kind: null, solverId: null, mode: null, attempts: 0, errorCode: null }),
    events(limit, profileId) {
      recorded.events.push(profileId === undefined ? { limit } : { limit, profileId });
      return EVENTS;
    },
    async testProvider(id): Promise<SolverTestResponse> {
      recorded.tests.push(id);
      if (id === "capzy") return { ok: false, errorCode: "ERROR_KEY_DENIED_ACCESS", message: "the key is refused" };
      if (id === "claude-vision") return { ok: true, balance: null };
      return { ok: true, balance: { amount: 4.2, currency: "USD", checkedAt: "2026-12-02T10:00:00.000Z" } };
    },
    setKey: (id, value) => keychain.set(solverKeyName(id), value),
    removeKey: (id) => keychain.remove(solverKeyName(id)),
    keyState,
  };
}

let dir: string;
let app: FastifyInstance;
let recorded: Recorded;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "solver-routes-"));
  recorded = { events: [], tests: [] };
  const keychain = await openFileKeychain(join(dir, "secrets.json"));
  app = buildHttpApi(new CoreApi({} as unknown as CoreContext), { solvers: solverService(keychain, recorded) });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

async function patch(body: unknown) {
  return app.inject({ method: "PATCH", url: "/api/solvers", payload: body as object });
}

describe("GET and PATCH /api/solvers", () => {
  it("answers the defaults with every chain entry in chain order", async () => {
    const response = await app.inject({ method: "GET", url: "/api/solvers" });
    expect(response.statusCode).toBe(200);
    const body = response.json() as SolversResponse;
    expect(body.settings).toEqual(defaultSolverSettings());
    expect(body.solvers.map((solver) => `${solver.label} ${solver.mode}`)).toEqual([
      "Built-in puzzle",
      "Claude vision puzzle",
      "OpenAI vision puzzle",
      "CapSolver puzzle",
      "2Captcha puzzle",
      "Anti-Captcha puzzle",
      "CapSolver token",
      "Capzy token",
      "2Captcha token",
      "Anti-Captcha token",
    ]);
  });

  it("saves a change and answers the whole view", async () => {
    const response = await patch({ attemptsPerSolver: 3, paidSolvesPerDay: 100, kinds: { arkose: false } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as SolversResponse;
    expect(body.settings).toMatchObject({ attemptsPerSolver: 3, paidSolvesPerDay: 100 });
    expect(body.settings.kinds).toMatchObject({ arkose: false, turnstile: true });
    expect(((await app.inject({ method: "GET", url: "/api/solvers" })).json() as SolversResponse).settings.attemptsPerSolver).toBe(3);
  });

  it("takes null for paid solves per day as no limit", async () => {
    await patch({ paidSolvesPerDay: 5 });
    const response = await patch({ paidSolvesPerDay: null });
    expect((response.json() as SolversResponse).settings.paidSolvesPerDay).toBeNull();
  });

  for (const [field, range] of Object.entries(SOLVER_SETTING_RANGES)) {
    it(`refuses ${field} outside ${range.min} to ${range.max} with 400 naming the field`, async () => {
      const values: unknown[] = [range.min - 1, range.max + 1, "3"];
      if (range.integer) values.push(range.min + 0.5);
      for (const value of values) {
        const response = await patch({ [field]: value });
        expect(response.statusCode, `${field} = ${JSON.stringify(value)}`).toBe(400);
        expect(response.json()).toMatchObject({ code: "invalid_solver_setting", field });
        expect(response.json().message).toContain(field);
      }
      expect(((await app.inject({ method: "GET", url: "/api/solvers" })).json() as SolversResponse).settings).toEqual(
        defaultSolverSettings(),
      );
    });
  }

  it("names the field of an unknown setting, a kind and a delay range", async () => {
    expect((await patch({ colour: "red" })).json()).toMatchObject({ field: "colour" });
    expect((await patch({ kinds: { frobnicate: true } })).json()).toMatchObject({ field: "kinds.frobnicate" });
    expect((await patch({ delayMinSeconds: 10, delayMaxSeconds: 5 })).json()).toMatchObject({ field: "delayMinSeconds" });
    expect((await patch({ chain: [{ id: "builtin", enabled: true }] })).json()).toMatchObject({ field: "chain" });
    expect((await patch({ excludedHosts: ["not a host"] })).statusCode).toBe(400);
  });
});

describe("PUT and DELETE /api/solver-keys/:provider", () => {
  it("writes the key under solver-key/ and never answers it", async () => {
    const put = await app.inject({ method: "PUT", url: "/api/solver-keys/capsolver", payload: { value: ` ${KEY} ` } });
    expect(put.statusCode).toBe(204);
    expect(put.body).toBe("");
    const secrets = JSON.parse(await readFile(join(dir, "secrets.json"), "utf8")) as Record<string, string>;
    expect(secrets[solverKeyName("capsolver")]).toBe(KEY);
    const view = await app.inject({ method: "GET", url: "/api/solvers" });
    expect(view.body).not.toContain(KEY);
    expect((view.json() as SolversResponse).solvers.find((solver) => solver.id === "capsolver")?.keySet).toBe(true);
  });

  it("writes a vision solver key under solver-key/ and never answers it (vision spec R1)", async () => {
    const VISION_KEY = "sk-ant-fake-vision-0123456789"; // fake key: publish-audit: allow, gitleaks:allow
    for (const provider of ["claude-vision", "openai-vision"] as const) {
      const put = await app.inject({ method: "PUT", url: `/api/solver-keys/${provider}`, payload: { value: VISION_KEY } });
      expect(put.statusCode).toBe(204);
      expect(put.body).toBe("");
    }
    const secrets = JSON.parse(await readFile(join(dir, "secrets.json"), "utf8")) as Record<string, string>;
    expect([secrets[solverKeyName("claude-vision")], secrets[solverKeyName("openai-vision")]]).toEqual([VISION_KEY, VISION_KEY]);
    const view = await app.inject({ method: "GET", url: "/api/solvers" });
    expect(view.body).not.toContain(VISION_KEY);
    const rows = (view.json() as SolversResponse).solvers.filter((solver) => solver.id.endsWith("-vision"));
    expect(rows.map((solver) => [solver.id, solver.keySet])).toEqual([
      ["claude-vision", true],
      ["openai-vision", true],
    ]);
    expect((await app.inject({ method: "DELETE", url: "/api/solver-keys/openai-vision" })).statusCode).toBe(204);
    const after = (await app.inject({ method: "GET", url: "/api/solvers" })).json() as SolversResponse;
    expect(after.solvers.find((solver) => solver.id === "openai-vision")?.keySet).toBe(false);
  });

  it("removes a key", async () => {
    await app.inject({ method: "PUT", url: "/api/solver-keys/2captcha", payload: { value: KEY } });
    expect((await app.inject({ method: "DELETE", url: "/api/solver-keys/2captcha" })).statusCode).toBe(204);
    const view = (await app.inject({ method: "GET", url: "/api/solvers" })).json() as SolversResponse;
    expect(view.solvers.find((solver) => solver.id === "2captcha")?.keySet).toBe(false);
  });

  it("refuses an empty or too long key without repeating it", async () => {
    for (const value of ["", "   ", 42, "k".repeat(513)]) {
      const response = await app.inject({ method: "PUT", url: "/api/solver-keys/capzy", payload: { value } });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: "invalid_solver_setting", field: "value" });
      expect(response.body).not.toContain("kkkk");
    }
  });

  it("answers 404 for builtin and an unknown provider", async () => {
    for (const provider of ["builtin", "nopecha"]) {
      const response = await app.inject({ method: "PUT", url: `/api/solver-keys/${provider}`, payload: { value: KEY } });
      expect(response.statusCode).toBe(404);
      expect(response.body).not.toContain(KEY);
    }
    expect((await app.inject({ method: "DELETE", url: "/api/solver-keys/builtin" })).statusCode).toBe(404);
  });
});

describe("POST /api/solvers/:provider/test", () => {
  it("answers the balance or the provider's error code", async () => {
    const ok = await app.inject({ method: "POST", url: "/api/solvers/capsolver/test" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ ok: true, balance: { amount: 4.2, currency: "USD" } });
    const refused = await app.inject({ method: "POST", url: "/api/solvers/capzy/test" });
    expect(refused.json()).toEqual({ ok: false, errorCode: "ERROR_KEY_DENIED_ACCESS", message: "the key is refused" });
    expect((await app.inject({ method: "POST", url: "/api/solvers/builtin/test" })).statusCode).toBe(404);
    const vision = await app.inject({ method: "POST", url: "/api/solvers/claude-vision/test" });
    expect(vision.statusCode).toBe(200);
    expect(vision.json()).toEqual({ ok: true, balance: null });
    expect(recorded.tests).toEqual(["capsolver", "capzy", "claude-vision"]);
  });
});

describe("GET /api/solvers/events", () => {
  it("passes limit 50 by default, and the profile filter", async () => {
    const response = await app.inject({ method: "GET", url: "/api/solvers/events" });
    expect(response.json()).toEqual(EVENTS);
    await app.inject({ method: "GET", url: "/api/solvers/events?limit=10&profileId=p1" });
    expect(recorded.events).toEqual([{ limit: 50 }, { limit: 10, profileId: "p1" }]);
  });

  it("refuses a limit outside 1 to 500 with 400 naming limit", async () => {
    for (const limit of ["0", "501", "2.5", "many"]) {
      const response = await app.inject({ method: "GET", url: `/api/solvers/events?limit=${limit}` });
      expect(response.statusCode, limit).toBe(400);
      expect(response.json()).toMatchObject({ field: "limit" });
    }
    expect(recorded.events).toEqual([]);
  });
});

describe("a core with no solver service", () => {
  it("answers 501 solvers_unavailable", async () => {
    const bare = buildHttpApi(new CoreApi({} as unknown as CoreContext));
    const response = await bare.inject({ method: "GET", url: "/api/solvers" });
    expect(response.statusCode).toBe(501);
    expect(response.json()).toMatchObject({ code: "solvers_unavailable" });
    await bare.close();
  });
});
