// Each registry entry against the fake provider (spec 2.7, D5, D12, 3.3 "Proxy tasks").

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProviderId } from "@antidetect/contracts";
import { createProviderSolver } from "../../src/solvers/providers/providerSolver.ts";
import { PROVIDER_REGISTRY, providerEntry, type CreateTaskProvider } from "../../src/solvers/providers/registry.ts";
import { createServiceState } from "../../src/solvers/serviceState.ts";
import type { Challenge, SolverProxy } from "../../src/solvers/types.ts";
import { atFake, fakeDelivery, fakeSolverContext, startFakeProvider, type FakeProvider } from "./fakeProvider.ts";

const KEY = "sk-secret-key-0123456789"; // fake key: publish-audit: allow, gitleaks:allow
const PROXY: SolverProxy = { scheme: "http", host: "198.51.100.7", port: 8080, login: "proxyuser", password: "proxy-pass-xyz" };
const UA = "Mozilla/5.0 (X11; Linux x86_64) FakeProfile/141";

function challenge(kind: Challenge["kind"], extra: Partial<Challenge> = {}): Challenge {
  return {
    kind,
    tabId: "tab-1",
    frameId: "frame-1",
    host: "shop.example.com",
    pageUrl: "https://shop.example.com/login",
    siteKey: "site-key-1",
    options: {},
    ...extra,
  };
}

let fake: FakeProvider;

beforeEach(async () => {
  fake = await startFakeProvider();
});

afterEach(async () => {
  await fake.close();
});

async function solveOnce(entry: CreateTaskProvider, target: Challenge, proxy: SolverProxy | undefined, solveThroughProxy = true) {
  const delivery = fakeDelivery(true);
  const solver = createProviderSolver({ entry: atFake(entry, fake), readKey: async () => KEY, state: createServiceState(entry.id), delivery });
  const ctx = fakeSolverContext({ proxy, userAgent: UA });
  ctx.settings.solveThroughProxy = solveThroughProxy;
  const usable = await solver.usable(target, ctx);
  const attempt = usable === true ? await solver.attempt(target, ctx) : null;
  const task = fake.requestsTo("/createTask")[0]?.body.task as Record<string, unknown> | undefined;
  return { usable, attempt, task, delivery, ctx };
}

// The createTask providers of the registry; the vision solvers have their own tests.
type TaskProviderId = Exclude<ProviderId, "claude-vision" | "openai-vision">;

const PROXYLESS: Record<TaskProviderId, Record<string, string | null>> = {
  capsolver: { turnstile: "AntiTurnstileTaskProxyLess", "recaptcha-v2": "ReCaptchaV2TaskProxyLess", arkose: null, "image-text": "ImageToTextTask" },
  capzy: { turnstile: "AntiTurnstileTaskProxyLess", "recaptcha-v2": "ReCaptchaV2TaskProxyLess", arkose: null, "image-text": "ImageToTextTask" },
  "2captcha": { turnstile: "TurnstileTaskProxyless", "recaptcha-v2": "RecaptchaV2TaskProxyless", arkose: "FunCaptchaTaskProxyless", "image-text": "ImageToTextTask" },
  anticaptcha: { turnstile: "TurnstileTaskProxyless", "recaptcha-v2": "RecaptchaV2TaskProxyless", arkose: "FunCaptchaTaskProxyless", "image-text": "ImageToTextTask" },
};

const WITH_PROXY: Record<TaskProviderId, Record<string, string | null>> = {
  capsolver: { turnstile: "AntiTurnstileTaskProxyLess", "recaptcha-v2": "ReCaptchaV2Task", "cloudflare-challenge": "AntiCloudflareTask" },
  capzy: { turnstile: "AntiTurnstileTask", "recaptcha-v2": "ReCaptchaV2Task", "cloudflare-challenge": "AntiCloudflareTask" },
  "2captcha": { turnstile: "TurnstileTask", "recaptcha-v2": "RecaptchaV2Task", "cloudflare-challenge": null },
  anticaptcha: { turnstile: "TurnstileTask", "recaptcha-v2": "RecaptchaV2Task", "cloudflare-challenge": null },
};

const ENTERPRISE: Record<TaskProviderId, [string, string]> = {
  capsolver: ["ReCaptchaV2EnterpriseTaskProxyLess", "ReCaptchaV2EnterpriseTask"],
  capzy: ["ReCaptchaV2EnterpriseTaskProxyLess", "ReCaptchaV2EnterpriseTask"],
  "2captcha": ["RecaptchaV2EnterpriseTaskProxyless", "RecaptchaV2EnterpriseTask"],
  anticaptcha: ["RecaptchaV2EnterpriseTaskProxyless", "RecaptchaV2EnterpriseTask"],
};

function assertNoCookie(value: unknown): void {
  expect(JSON.stringify(value).toLowerCase()).not.toContain("cookie");
}

describe("the registry", () => {
  it("holds the four providers of 2.7 with their base URLs and poll intervals", () => {
    expect(PROVIDER_REGISTRY.map((entry) => [entry.id, entry.label, entry.baseUrl, entry.pollMs, entry.proxyFormat])).toEqual([
      ["capsolver", "CapSolver", "https://api.capsolver.com", 3000, "capsolver-string"],
      ["capzy", "Capzy", "https://api.capzy.ai", 2000, "fields"],
      ["2captcha", "2Captcha", "https://api.2captcha.com", 5000, "fields"],
      ["anticaptcha", "Anti-Captcha", "https://api.anti-captcha.com", 5000, "fields"],
    ]);
    expect(providerEntry("capzy").reportIncorrect).toBe("/reportIncorrectCaptcha");
  });
});

describe.each(PROVIDER_REGISTRY.map((entry) => [entry.id as TaskProviderId, entry] as const))("%s", (id, entry) => {
  it.each(Object.entries(PROXYLESS[id]))("sends the proxyless %s task with no proxy field", async (kind, type) => {
    const target = challenge(kind as Challenge["kind"], kind === "image-text" ? { box: { x: 10, y: 20, width: 120, height: 40 }, siteKey: undefined } : {});
    const { usable, attempt, task, ctx } = await solveOnce(entry, target, PROXY, false);
    if (type === null) {
      expect(usable).toBe("kind");
      expect(fake.requests).toHaveLength(0);
      return;
    }
    expect(attempt?.outcome).toBe("solved");
    expect(task?.type).toBe(type);
    for (const field of ["proxy", "proxyType", "proxyAddress", "proxyPort", "proxyLogin", "proxyPassword", "userAgent"]) {
      expect(task).not.toHaveProperty(field);
    }
    assertNoCookie(fake.requests);
    if (kind === "image-text") {
      expect(task?.body).toBe("aW1hZ2U=");
      expect(ctx.screenshots).toEqual([{ clip: { x: 10, y: 20, width: 120, height: 40 }, tab: "tab-1" }]);
    } else {
      expect(task?.websiteURL).toBe("https://shop.example.com/login");
    }
  });

  it.each(Object.entries(WITH_PROXY[id]))("sends the %s task through a fixed proxy when the provider has that variant", async (kind, type) => {
    const { usable, task } = await solveOnce(entry, challenge(kind as Challenge["kind"]), PROXY);
    if (type === null) {
      expect(usable).toBe("kind");
      expect(fake.requests).toHaveLength(0);
      return;
    }
    expect(task?.type).toBe(type);
    const proxied = type !== "AntiTurnstileTaskProxyLess";
    if (!proxied) {
      expect(task).not.toHaveProperty("proxy");
      expect(task).not.toHaveProperty("userAgent");
      return;
    }
    expect(task?.userAgent).toBe(UA);
    if (entry.proxyFormat === "capsolver-string") {
      expect(task?.proxy).toBe("http:198.51.100.7:8080:proxyuser:proxy-pass-xyz");
      expect(task).not.toHaveProperty("proxyAddress");
    } else {
      expect(task).toMatchObject({ proxyType: "http", proxyAddress: "198.51.100.7", proxyPort: 8080, proxyLogin: "proxyuser", proxyPassword: "proxy-pass-xyz" });
      expect(task).not.toHaveProperty("proxy");
    }
    assertNoCookie(fake.requests.map((request) => request.body));
  });

  it("sends the Enterprise names for an Enterprise reCAPTCHA, with and without the proxy", async () => {
    const target = challenge("recaptcha-v2", { options: { enterprise: true, invisible: true } });
    const proxyless = await solveOnce(entry, target, undefined);
    expect(proxyless.task).toMatchObject({ type: ENTERPRISE[id][0], websiteKey: "site-key-1", isInvisible: true });
    fake.requests.length = 0;
    const proxied = await solveOnce(entry, target, PROXY);
    expect(proxied.task?.type).toBe(ENTERPRISE[id][1]);
  });

  it("gives the proxyless variant for a proxy with no login, a socks5 proxy keeps its scheme", async () => {
    const noLogin = await solveOnce(entry, challenge("recaptcha-v2"), { scheme: "http", host: "198.51.100.7", port: 8080 });
    expect(String(noLogin.task?.type)).toMatch(/ProxyLess$|Proxyless$/);
    fake.requests.length = 0;
    const socks = await solveOnce(entry, challenge("recaptcha-v2"), { ...PROXY, scheme: "socks5" });
    const scheme = entry.proxyFormat === "capsolver-string" ? String(socks.task?.proxy).split(":")[0] : socks.task?.proxyType;
    expect(scheme).toBe("socks5");
  });

  it("never writes the key or the proxy password to a log line", async () => {
    fake.reply("/createTask", { body: { errorId: 1, errorCode: "ERROR_CAPTCHA_UNSOLVABLE", errorDescription: `bad ${KEY} via ${PROXY.password}` } });
    const { attempt, ctx } = await solveOnce(entry, challenge("recaptcha-v2"), PROXY);
    expect(attempt?.outcome).toBe("failed");
    expect(fake.requestsTo("/createTask")[0]?.body.clientKey).toBe(KEY);
    expect(ctx.lines.length).toBeGreaterThan(0);
    for (const line of ctx.lines) {
      expect(line).not.toContain(KEY);
      expect(line).not.toContain(PROXY.password);
    }
  });
});

describe("task fields per provider", () => {
  const turnstile = challenge("turnstile", { options: { action: "login", cdata: "c-123" } });

  it.each([
    ["capsolver", { metadata: { action: "login", cdata: "c-123" } }],
    ["capzy", { action: "login", cdata: "c-123" }],
    ["2captcha", { action: "login", data: "c-123" }],
    ["anticaptcha", { action: "login", data: "c-123" }],
  ] as const)("%s sends the Turnstile options under its own names", async (id, fields) => {
    const { task } = await solveOnce(providerEntry(id), turnstile, undefined);
    expect(task).toMatchObject({ websiteURL: "https://shop.example.com/login", websiteKey: "site-key-1", ...fields });
  });

  it("sends the Arkose public key, subdomain and blob to 2Captcha", async () => {
    const arkose = challenge("arkose", { siteKey: "ARKOSE-PK", options: { arkoseSubdomain: "client-api.arkoselabs.com", arkoseBlob: "blob-1" } });
    const { task, delivery } = await solveOnce(providerEntry("2captcha"), arkose, undefined);
    expect(task).toEqual({
      type: "FunCaptchaTaskProxyless",
      websiteURL: "https://shop.example.com/login",
      websitePublicKey: "ARKOSE-PK",
      funcaptchaApiJSSubdomain: "client-api.arkoselabs.com",
      data: JSON.stringify({ blob: "blob-1" }),
    });
    expect(delivery.delivered[0]?.answer).toEqual({ token: "fake-token" });
  });

  it("hands the cf_clearance cookie and user agent of a Cloudflare answer to the delivery", async () => {
    const page = challenge("cloudflare-challenge", { frameId: undefined, siteKey: undefined });
    const { task, delivery, attempt } = await solveOnce(providerEntry("capzy"), page, PROXY);
    expect(task?.type).toBe("AntiCloudflareTask");
    expect(attempt).toMatchObject({ outcome: "solved", solverId: "capzy", costCents: 0.12 });
    expect(delivery.delivered[0]?.answer).toEqual({ cookies: { cf_clearance: "fake-clearance" }, userAgent: "FakeProvider/1.0" });
  });

  it("skips a Cloudflare challenge page with no fixed proxy, or with the proxy setting off", async () => {
    expect((await solveOnce(providerEntry("capsolver"), challenge("cloudflare-challenge"), undefined)).usable).toBe("no-proxy");
    expect((await solveOnce(providerEntry("capsolver"), challenge("cloudflare-challenge"), PROXY, false)).usable).toBe("no-proxy");
    expect(fake.requests).toHaveLength(0);
  });

  it("uses a synchronous CapSolver image answer with no getTaskResult call", async () => {
    fake.reply("/createTask", { body: { errorId: 0, status: "ready", solution: { text: "x7k2p" } } });
    const image = challenge("image-text", { siteKey: undefined, box: { x: 0, y: 0, width: 100, height: 30 } });
    const { attempt, delivery } = await solveOnce(providerEntry("capsolver"), image, undefined);
    expect(attempt).toMatchObject({ outcome: "solved", costCents: 0.04 });
    expect(delivery.delivered[0]?.answer).toEqual({ text: "x7k2p" });
    expect(fake.requestsTo("/getTaskResult")).toHaveLength(0);
  });

  it("lists the kinds of each entry for the solver view, each a token entry", () => {
    const links = PROVIDER_REGISTRY.map((entry) => createProviderSolver({ entry, readKey: async () => KEY, state: createServiceState(entry.id), delivery: fakeDelivery() }));
    expect(new Set(links.map((link) => link.mode))).toEqual(new Set(["token"]));
    const kinds = Object.fromEntries(links.map((link) => [link.id, link.kinds]));
    expect(kinds).toEqual({
      capsolver: ["turnstile", "cloudflare-challenge", "recaptcha-v2", "image-text"],
      capzy: ["turnstile", "cloudflare-challenge", "recaptcha-v2", "image-text"],
      "2captcha": ["turnstile", "recaptcha-v2", "arkose", "image-text"],
      anticaptcha: ["turnstile", "recaptcha-v2", "arkose", "image-text"],
    });
  });

  it("refuses hCaptcha at every provider with no request", async () => {
    for (const entry of PROVIDER_REGISTRY) {
      expect((await solveOnce(entry, challenge("hcaptcha"), PROXY)).usable).toBe("kind");
    }
    expect(fake.requests).toHaveLength(0);
  });
});
