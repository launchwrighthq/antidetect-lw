import { afterEach, describe, expect, it, vi } from "vitest";
import { AntidetectError, TimeoutError } from "../../src/index.ts";
import { FakeSession } from "../../src/testing.ts";

function gate(): { open: () => void; wait: Promise<void> } {
  let open = (): void => undefined;
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { open, wait };
}

async function codeOf(promise: Promise<unknown>): Promise<[string, number | null]> {
  const error = await promise.then(
    () => expect.fail("the call did not throw"),
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AntidetectError);
  return [(error as AntidetectError).code, (error as AntidetectError).status];
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("FakeSession response waits", () => {
  it("gives each wait the next matching exchange", async () => {
    const fake = new FakeSession();
    fake.addResponse("https://x.test/check", { body: { free: false } });
    fake.addResponse("https://x.test/other");
    fake.addResponse("https://x.test/check", { body: { free: true } });
    for (const expected of [false, true]) {
      const response = await fake.expectResponse("*/check", () => undefined);
      expect(await response.json()).toEqual({ free: expected });
      expect(response.headers["content-type"]).toBe("application/json");
    }
    await expect(fake.expectResponse("*/check", () => undefined)).rejects.toBeInstanceOf(TimeoutError);
  });

  it("keeps wait ids unique when an older wait ends first", async () => {
    const fake = new FakeSession();
    for (const name of ["a", "b", "c"]) fake.addResponse(`https://x.test/${name}`, { body: name });
    const [firstGate, secondGate] = [gate(), gate()];
    const first = fake.expectResponse("*/a", () => firstGate.wait);
    const second = fake.expectResponse("*/b", () => secondGate.wait);
    firstGate.open();
    const firstBody = await (await first).body();
    const third = fake.expectResponse("*/c", () => undefined);
    secondGate.open();
    const bodies = [firstBody, await (await second).body(), await (await third).body()];
    expect(bodies.map(String)).toEqual(["a", "b", "c"]);
  });

  it("lets a failed request match only a wait with no status", async () => {
    const fake = new FakeSession();
    fake.addResponse("https://x.test/api", { netError: "ERR_CONNECTION_RESET" });
    await expect(fake.expectResponse("*/api", () => undefined, { status: 200 })).rejects.toBeInstanceOf(TimeoutError);
    const response = await fake.expectResponse("*/api", () => undefined);
    expect([response.status, response.netError]).toEqual([null, "ERR_CONNECTION_RESET"]);
  });

  it("expires a wait with no outcome call", async () => {
    const fake = new FakeSession();
    fake.addResponse("https://x.test/check", { body: "late" });
    let now = 1_000_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const waiting = fake.expectResponse("*/check", () => (now += 121_000), { timeoutMs: 1000 });
    expect(await codeOf(waiting)).toEqual(["no_such_wait", 422]);
  });

  it("answers no_such_wait to a second outcome call and refuses a long expireMs", async () => {
    const fake = new FakeSession();
    fake.addResponse("https://x.test/check");
    const { waitId } = (await fake._tool("arm_response_wait", { url: "*/check" })) as { waitId: string };
    await fake._tool("response_wait_outcome", { waitId, timeoutMs: 0 });
    expect(await codeOf(fake._tool("response_wait_outcome", { waitId, timeoutMs: 0 }))).toEqual(["no_such_wait", 422]);
    await expect(fake._tool("arm_response_wait", { url: "*", expireMs: 600001 })).rejects.toThrow(/expireMs/);
  });
});

describe("FakeSession captures", () => {
  it("lists the exchanges its filter matches and reads their bodies", async () => {
    const fake = new FakeSession();
    fake.addResponse("https://x.test/api/a", { body: "alpha", headers: { "x-id": "1" }, requestBody: { q: 1 } });
    fake.addResponse("https://x.test/static/b.css");
    const capture = await fake.capture({ urls: ["*/api/*"] });
    const [request] = await capture.requests();
    expect(request?.url).toBe("https://x.test/api/a");
    expect(String(await capture.body(request!.requestId))).toBe("alpha");
    await capture.stop();
    expect(fake.calls.map(([tool]) => tool)).toContain("stop_network_capture");
  });

  it("refuses a read before any capture", async () => {
    const fake = new FakeSession();
    expect(await codeOf(fake._tool("read_captured_requests", {}))).toEqual(["capture_not_started", 422]);
  });
});

describe("FakeSession captchas", () => {
  const turnstile = {
    kind: "turnstile",
    frameId: "f3",
    host: "example.com",
    siteKey: "1x00000000000000000000AA",
    coveredBy: ["builtin", "capsolver"],
    covering: [
      { id: "builtin", mode: "puzzle" },
      { id: "capsolver", mode: "token" },
    ],
  };

  it("lists and solves a scripted captcha", async () => {
    const fake = new FakeSession();
    expect(await fake.captchaState()).toEqual([]);
    expect((await fake.solveCaptcha()).outcome).toBe("gone");
    fake.addCaptcha("turnstile", { frame: "f3", siteKey: "1x00000000000000000000AA", coveredBy: ["builtin", "capsolver"] });
    expect(await fake.captchaState()).toEqual([turnstile]);
    expect(await fake.solveCaptcha({ timeoutMs: 5000 })).toEqual({
      outcome: "solved",
      kind: "turnstile",
      solverId: "builtin",
      mode: "puzzle",
      attempts: 1,
      errorCode: null,
    });
    expect(await fake.captchaState()).toEqual([]);
    expect(fake.calls).toContainEqual(["solve_captcha", { timeoutMs: 5000 }]);
  });

  it("solves with the first scripted chain entry and lists each id once", async () => {
    const fake = new FakeSession();
    fake.addCaptcha("recaptcha-v2", {
      covering: [
        { id: "capsolver", mode: "puzzle" },
        { id: "capsolver", mode: "token" },
      ],
    });
    const [entry] = await fake.captchaState();
    expect([entry?.coveredBy, entry?.covering.length]).toEqual([["capsolver"], 2]);
    const result = await fake.solveCaptcha();
    expect([result.outcome, result.solverId, result.mode]).toEqual(["solved", "capsolver", "puzzle"]);
  });

  it("answers no-solver and keeps the captcha", async () => {
    const fake = new FakeSession();
    fake.addCaptcha("hcaptcha", { host: "example.com", coveredBy: [] });
    const result = await fake.solveCaptcha();
    expect([result.outcome, result.kind, result.solverId, result.mode]).toEqual(["no-solver", "hcaptcha", null, null]);
    expect(await fake.captchaState()).toHaveLength(1);
  });

  it("lets an answer override the run", async () => {
    const fake = new FakeSession();
    fake.addCaptcha("recaptcha-v2");
    const failed = { outcome: "failed", kind: "recaptcha-v2", solverId: "capzy", mode: "token", attempts: 4, errorCode: "ERROR_CAPTCHA_UNSOLVABLE" };
    fake.answer("solve_captcha", failed);
    expect(await fake.solveCaptcha()).toEqual(failed);
  });
});
