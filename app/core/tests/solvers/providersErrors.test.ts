// Provider errors, timeouts, the Test button and the wrong-answer report (spec 2.5, 2.7, 2.8),
// and the service state that the token link shares with the puzzle link (puzzle mode spec D9).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPostJson } from "../../src/solvers/providers/postJson.ts";
import { ProviderError, providerNextStep } from "../../src/solvers/providers/providerErrors.ts";
import { createProviderSolver } from "../../src/solvers/providers/providerSolver.ts";
import { providerEntry } from "../../src/solvers/providers/registry.ts";
import { createServiceState, type ServiceState } from "../../src/solvers/serviceState.ts";
import type { Challenge } from "../../src/solvers/types.ts";
import { atFake, fakeDelivery, fakeSolverContext, PROCESSING, providerError, startFakeProvider, type FakeProvider } from "./fakeProvider.ts";

const RECAPTCHA: Challenge = {
  kind: "recaptcha-v2",
  tabId: "tab-1",
  frameId: "frame-1",
  host: "shop.example.com",
  pageUrl: "https://shop.example.com/login",
  siteKey: "site-key-1",
  options: {},
};

const IMAGE: Challenge = { ...RECAPTCHA, kind: "image-text", siteKey: undefined, recipe: "facebook-text", box: { x: 0, y: 0, width: 100, height: 30 } };

let fake: FakeProvider;
let key: string | null;

beforeEach(async () => {
  fake = await startFakeProvider();
  key = "key-one";
});

afterEach(async () => {
  await fake.close();
});

function solverFor(id: "capsolver" | "capzy" | "2captcha" = "capsolver", delivery = fakeDelivery(true), http = createPostJson(), state: ServiceState = createServiceState(id)) {
  return createProviderSolver({ entry: atFake(providerEntry(id), fake), readKey: async () => key, state, delivery, http });
}

describe("providerNextStep", () => {
  it.each([
    ["ERROR_KEY_DENIED_ACCESS", "unavailable"],
    ["ERROR_ZERO_BALANCE", "unavailable"],
    ["ERROR_WRONG_USER_KEY", "unavailable"],
    ["ERROR_KEY_DOES_NOT_EXIST", "unavailable"],
    ["ERROR_TASK_NOT_SUPPORTED", "task-refused"],
    ["ERROR_WRONG_TASK_TYPE", "task-refused"],
    ["ERROR_RATE_LIMIT", "rate-limit"],
    ["ERROR_CAPTCHA_UNSOLVABLE", "failed"],
    ["ERROR_TASK_TIMEOUT", "failed"],
    ["answer_timeout", "failed"],
    ["network_error", "failed"],
    ["http_503", "failed"],
    ["ERROR_SOMETHING_NEW", "failed"],
  ])("maps %s to %s", (code, step) => {
    expect(providerNextStep(code)).toBe(step);
  });
});

describe("the provider solver after an error", () => {
  it.each(["ERROR_ZERO_BALANCE", "ERROR_KEY_DENIED_ACCESS"])("marks itself unavailable on %s until the key changes", async (code) => {
    const solver = solverFor();
    const ctx = fakeSolverContext();
    fake.reply("/createTask", providerError(code));
    expect(await solver.attempt(RECAPTCHA, ctx)).toEqual({ outcome: "failed", errorCode: code, solverId: "capsolver" });
    expect(await solver.usable(RECAPTCHA, ctx)).toBe("unavailable");
    expect(solver.unavailableCode()).toBe(code);
    key = "key-two";
    expect(await solver.usable(RECAPTCHA, ctx)).toBe(true);
    expect(solver.unavailableCode()).toBeNull();
  });

  it("clears the unavailable mark when the Test button gets a balance", async () => {
    const solver = solverFor();
    const ctx = fakeSolverContext();
    fake.reply("/createTask", providerError("ERROR_ZERO_BALANCE"));
    await solver.attempt(RECAPTCHA, ctx);
    const balance = await solver.testBalance();
    expect(balance).toMatchObject({ amount: 12.5, currency: "USD" });
    expect(await solver.usable(RECAPTCHA, ctx)).toBe(true);
    expect(fake.requestsTo("/getBalance")[0]?.body).toEqual({ clientKey: "key-one" });
  });

  it("gives the provider code of a failed Test and marks a key error", async () => {
    const solver = solverFor();
    fake.reply("/getBalance", providerError("ERROR_KEY_DENIED_ACCESS", "key-one is denied"));
    const error = await solver.testBalance().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code).toBe("ERROR_KEY_DENIED_ACCESS");
    expect((error as ProviderError).message).not.toContain("key-one");
    expect(solver.unavailableCode()).toBe("ERROR_KEY_DENIED_ACCESS");
  });

  it("refuses a Test with no key and calls no provider", async () => {
    key = null;
    const error = await solverFor().testBalance().catch((caught: unknown) => caught);
    expect((error as ProviderError).code).toBe("no_key");
    expect(fake.requests).toHaveLength(0);
  });

  it("skips the task type the provider refused until restart, and keeps other types", async () => {
    const solver = solverFor();
    const ctx = fakeSolverContext();
    fake.reply("/createTask", providerError("ERROR_TASK_NOT_SUPPORTED"));
    expect((await solver.attempt(RECAPTCHA, ctx)).errorCode).toBe("ERROR_TASK_NOT_SUPPORTED");
    expect(await solver.usable(RECAPTCHA, ctx)).toBe("kind");
    expect(await solver.usable({ ...RECAPTCHA, kind: "turnstile" }, ctx)).toBe(true);
  });

  it("pauses 10 s after ERROR_RATE_LIMIT", async () => {
    const solver = solverFor();
    const ctx = fakeSolverContext();
    fake.reply("/createTask", providerError("ERROR_RATE_LIMIT"));
    expect((await solver.attempt(RECAPTCHA, ctx)).errorCode).toBe("ERROR_RATE_LIMIT");
    expect(await solver.usable(RECAPTCHA, ctx)).toBe("unavailable");
    await ctx.clock.sleep(9_999);
    expect(await solver.usable(RECAPTCHA, ctx)).toBe("unavailable");
    await ctx.clock.sleep(1);
    expect(await solver.usable(RECAPTCHA, ctx)).toBe(true);
  });

  it.each([
    ["ERROR_CAPTCHA_UNSOLVABLE", providerError("ERROR_CAPTCHA_UNSOLVABLE")],
    ["http_502", { status: 502, raw: "<html>bad gateway</html>" }],
    ["http_403", { status: 403, raw: "" }],
    ["bad_response", { status: 200, raw: "<html>not json</html>" }],
  ] as const)("counts %s as a failed attempt and stays usable", async (code, reply) => {
    const solver = solverFor();
    const ctx = fakeSolverContext();
    fake.reply("/createTask", reply);
    expect(await solver.attempt(RECAPTCHA, ctx)).toEqual({ outcome: "failed", errorCode: code, solverId: "capsolver" });
    expect(await solver.usable(RECAPTCHA, ctx)).toBe(true);
  });

  it("counts an error during polling as a failed attempt", async () => {
    fake.reply("/getTaskResult", PROCESSING, providerError("ERROR_CAPTCHA_UNSOLVABLE"));
    const attempt = await solverFor().attempt(RECAPTCHA, fakeSolverContext());
    expect(attempt.errorCode).toBe("ERROR_CAPTCHA_UNSOLVABLE");
    expect(fake.requestsTo("/getTaskResult")).toHaveLength(2);
    expect(fake.requestsTo("/getTaskResult")[0]?.body).toEqual({ clientKey: "key-one", taskId: "task-1" });
  });

  it("counts a network error as a failed attempt", async () => {
    const entry = { ...providerEntry("capsolver"), baseUrl: "http://127.0.0.1:1" };
    const solver = createProviderSolver({ entry, readKey: async () => "key-one", state: createServiceState("capsolver"), delivery: fakeDelivery() });
    expect((await solver.attempt(RECAPTCHA, fakeSolverContext())).errorCode).toBe("network_error");
  });

  it("stops polling at the answer timeout", async () => {
    fake.reply("/getTaskResult", ...Array.from({ length: 100 }, () => PROCESSING));
    const ctx = fakeSolverContext();
    ctx.settings.answerTimeoutSeconds = 30;
    const solver = createProviderSolver({ entry: atFake(providerEntry("capsolver"), fake, 3000), readKey: async () => key, state: createServiceState("capsolver"), delivery: fakeDelivery() });
    const started = ctx.clock.now().getTime();
    const attempt = await solver.attempt(RECAPTCHA, ctx);
    expect(attempt).toEqual({ outcome: "failed", errorCode: "answer_timeout", solverId: "capsolver" });
    expect(fake.requestsTo("/getTaskResult")).toHaveLength(10);
    expect(ctx.clock.now().getTime() - started).toBe(30_000);
  });

  it("gives up on one HTTP request after the request timeout", async () => {
    fake.reply("/createTask", { delayMs: 500, body: { errorId: 0, taskId: "slow" } });
    const solver = solverFor("capsolver", fakeDelivery(), createPostJson(50));
    const attempt = await solver.attempt(RECAPTCHA, fakeSolverContext());
    expect(attempt.errorCode).toBe("request_timeout");
  });

  it("rethrows the abort of the context and records nothing", async () => {
    const controller = new AbortController();
    fake.reply("/createTask", { delayMs: 200, body: { errorId: 0, taskId: "slow" } });
    const ctx = fakeSolverContext({ signal: controller.signal });
    const pending = solverFor().attempt(RECAPTCHA, ctx);
    setTimeout(() => controller.abort(new Error("watcher stopped")), 20);
    await expect(pending).rejects.toThrow("watcher stopped");
  });
});

describe("the service state shared with the puzzle link (puzzle mode 3.3 Shared key state, D9)", () => {
  it("makes the token link unavailable after a key error of the puzzle link, until Test clears the service", async () => {
    const state = createServiceState("capsolver");
    const token = solverFor("capsolver", fakeDelivery(true), createPostJson(), state);
    const ctx = fakeSolverContext();
    state.noteError("ERROR_KEY_DENIED_ACCESS", "key-one", ctx.clock.now().getTime());
    expect(await token.usable(RECAPTCHA, ctx)).toBe("unavailable");
    expect(token.unavailableCode()).toBe("ERROR_KEY_DENIED_ACCESS");
    await token.testBalance();
    expect(state.unavailableCode()).toBeNull();
    expect(await token.usable(RECAPTCHA, ctx)).toBe(true);
  });

  it("puts a key error and a rate-limit pause of the token link on the service", async () => {
    const state = createServiceState("capsolver");
    const ctx = fakeSolverContext();
    fake.reply("/createTask", providerError("ERROR_ZERO_BALANCE"));
    await solverFor("capsolver", fakeDelivery(true), createPostJson(), state).attempt(RECAPTCHA, ctx);
    expect(state.unavailableCode()).toBe("ERROR_ZERO_BALANCE");
    expect(state.blocked("key-one", ctx.clock.now().getTime())).toBe(true);
    const paused = createServiceState("capsolver");
    fake.reply("/createTask", providerError("ERROR_RATE_LIMIT"));
    await solverFor("capsolver", fakeDelivery(true), createPostJson(), paused).attempt(RECAPTCHA, ctx);
    expect(paused.blocked("key-one", ctx.clock.now().getTime())).toBe(true);
  });

  it("keeps a refused task type a mark of the token link only", async () => {
    const state = createServiceState("capsolver");
    const ctx = fakeSolverContext();
    fake.reply("/createTask", providerError("ERROR_TASK_NOT_SUPPORTED"));
    const token = solverFor("capsolver", fakeDelivery(true), createPostJson(), state);
    await token.attempt(RECAPTCHA, ctx);
    expect(await token.usable(RECAPTCHA, ctx)).toBe("kind");
    expect(state.blocked("key-one", ctx.clock.now().getTime())).toBe(false);
  });
});

describe("the success check and the wrong-answer report", () => {
  it("fails a delivered answer whose check fails and keeps its cost", async () => {
    const attempt = await solverFor("capsolver", fakeDelivery(false)).attempt(RECAPTCHA, fakeSolverContext());
    expect(attempt).toEqual({ outcome: "failed", errorCode: "check_failed", costCents: 0.08, solverId: "capsolver" });
  });

  it("reports a wrong image answer to Capzy with the task id", async () => {
    const attempt = await solverFor("capzy", fakeDelivery(false)).attempt(IMAGE, fakeSolverContext());
    expect(attempt.errorCode).toBe("check_failed");
    await vi.waitFor(() => {
      expect(fake.requestsTo("/reportIncorrectCaptcha").map((request) => request.body)).toEqual([{ clientKey: "key-one", taskId: "task-1" }]);
    });
  });

  it("returns before the report answers, and logs a failed report", async () => {
    fake.reply("/reportIncorrectCaptcha", { status: 500, raw: "", delayMs: 300 });
    const ctx = fakeSolverContext();
    const attempt = await solverFor("capzy", fakeDelivery(false)).attempt(IMAGE, ctx);
    expect(attempt.errorCode).toBe("check_failed");
    expect(ctx.lines.some((line) => line.includes("wrong-answer report failed"))).toBe(false);
    await vi.waitFor(() => {
      expect(ctx.lines.some((line) => line.includes("wrong-answer report failed: ProviderError: capzy /reportIncorrectCaptcha: HTTP 500"))).toBe(true);
    });
  });

  it("sends no report for a provider without a report call", async () => {
    await solverFor("2captcha", fakeDelivery(false)).attempt(IMAGE, fakeSolverContext());
    expect(fake.requests.map((request) => request.path)).toEqual(["/createTask", "/getTaskResult"]);
  });

  it("passes the start time of the try to the success check", async () => {
    const delivery = fakeDelivery(true);
    let since = -1;
    delivery.checkSuccess = async (_challenge, _ctx, sinceMs) => {
      since = sinceMs;
      return true;
    };
    const ctx = fakeSolverContext();
    const start = ctx.clock.now().getTime();
    await solverFor("capsolver", delivery).attempt(RECAPTCHA, ctx);
    expect(since).toBe(start);
  });

  it("refuses an answer that lacks the field of its kind", async () => {
    fake.reply("/getTaskResult", { body: { errorId: 0, status: "ready", solution: { token: "wrong-field" } } });
    const delivery = fakeDelivery(true);
    const attempt = await solverFor("capsolver", delivery).attempt(RECAPTCHA, fakeSolverContext());
    expect(attempt.errorCode).toBe("answer_incomplete");
    expect(delivery.delivered).toHaveLength(0);
  });

  it("gives no-key with no request when the key is not set", async () => {
    key = "";
    expect(await solverFor().usable(RECAPTCHA, fakeSolverContext())).toBe("no-key");
    expect(fake.requests).toHaveLength(0);
  });
});
