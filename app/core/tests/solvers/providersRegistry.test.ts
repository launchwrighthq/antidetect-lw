// A new provider with the createTask protocol is one registry entry (spec D12, 1 item 5).

import { afterEach, beforeEach, expect, it } from "vitest";
import type { ProviderId } from "@antidetect/contracts";
import { createProviderSolver } from "../../src/solvers/providers/providerSolver.ts";
import { PROVIDER_REGISTRY, type CreateTaskProvider } from "../../src/solvers/providers/registry.ts";
import { createServiceState } from "../../src/solvers/serviceState.ts";
import type { Challenge } from "../../src/solvers/types.ts";
import { fakeDelivery, fakeSolverContext, startFakeProvider, type FakeProvider } from "./fakeProvider.ts";

let fake: FakeProvider;

beforeEach(async () => {
  fake = await startFakeProvider();
});

afterEach(async () => {
  await fake.close();
});

it("solves a Turnstile fixture through a fifth entry and no other code", async () => {
  // SOLVER_IDS lists the providers of the chain; a real new provider also adds its id there.
  const testProvider: CreateTaskProvider = {
    id: "testprovider" as ProviderId,
    label: "Test provider",
    baseUrl: fake.baseUrl,
    pollMs: 1,
    proxyFormat: "fields",
    turnstileOptions: "action-cdata",
    tasks: { turnstile: { proxyless: "TestTurnstileProxyless", withProxy: "TestTurnstile" } },
    pricePer1000Cents: { turnstile: 250 },
  };
  fake.reply("/getTaskResult", { body: { errorId: 0, status: "processing" } }, { body: { errorId: 0, status: "ready", solution: { token: "t-5" } } });
  const delivery = fakeDelivery(true);
  const solver = createProviderSolver({ entry: testProvider, readKey: async () => "test-key", state: createServiceState(testProvider.id), delivery });
  const fixture: Challenge = {
    kind: "turnstile",
    tabId: "tab-1",
    frameId: "frame-1",
    host: "fixture.test",
    pageUrl: "https://fixture.test/turnstile",
    siteKey: "1x00000000000000000000AA",
    options: { action: "signup" },
  };
  const ctx = fakeSolverContext();

  expect(solver).toMatchObject({ id: "testprovider", paid: true, kinds: ["turnstile"] });
  expect(await solver.usable(fixture, ctx)).toBe(true);
  expect(await solver.attempt(fixture, ctx)).toEqual({ outcome: "solved", costCents: 0.25, solverId: "testprovider" });
  expect(fake.requests.map((request) => request.path)).toEqual(["/createTask", "/getTaskResult", "/getTaskResult"]);
  expect(fake.requestsTo("/createTask")[0]?.body).toEqual({
    clientKey: "test-key",
    task: { type: "TestTurnstileProxyless", websiteURL: "https://fixture.test/turnstile", websiteKey: "1x00000000000000000000AA", action: "signup" },
  });
  expect(delivery.delivered).toEqual([{ challenge: fixture, answer: { token: "t-5" } }]);
});

it("lists the puzzle tasks of captcha puzzle mode 2.3, each with a price", () => {
  const puzzles = Object.fromEntries(PROVIDER_REGISTRY.map((entry) => [entry.id, entry.puzzle]));
  expect(puzzles).toEqual({
    capsolver: { grid: { type: "ReCaptchaV2Classification", pricePer1000Cents: 40 } },
    capzy: undefined,
    "2captcha": { grid: { type: "GridTask", pricePer1000Cents: 0 }, point: { type: "CoordinatesTask", pricePer1000Cents: 110 } },
    anticaptcha: {
      grid: { type: "ImageToCoordinatesTask", pricePer1000Cents: 200 },
      point: { type: "ImageToCoordinatesTask", pricePer1000Cents: 200 },
    },
  });
});
