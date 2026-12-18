// The createTask providers of version 1 (spec 2.7, D12). Task names, proxy formats,
// polling intervals and prices come from the tables of 2.7, read from the provider
// docs on 2026-12-02. A provider that speaks the same protocol is one more entry.

import type { ProviderId } from "@antidetect/contracts";
import type { ProviderEntry, ProviderTaskTypes } from "../types.ts";

/** A registry entry; the reCAPTCHA v2 Enterprise names sit beside tasks, since Enterprise is not a kind of its own. */
export interface CreateTaskProvider extends ProviderEntry {
  recaptchaEnterprise?: ProviderTaskTypes;
  recaptchaEnterprisePricePer1000Cents?: number;
  /** The puzzle tasks of the entry (captcha puzzle mode spec 2.5, 2.6); absent, the entry has no puzzle mode. */
  puzzle?: PuzzleTasks;
}

/** One puzzle task type and its price per 1000 tasks in cents. */
export interface PuzzleTask {
  type: string;
  pricePer1000Cents: number;
}

/** grid answers a reCAPTCHA grid ask, point answers an hCaptcha click round. */
export interface PuzzleTasks {
  grid?: PuzzleTask;
  point?: PuzzleTask;
}

const CAPSOLVER: CreateTaskProvider = {
  id: "capsolver",
  label: "CapSolver",
  baseUrl: "https://api.capsolver.com",
  pollMs: 3000,
  proxyFormat: "capsolver-string",
  turnstileOptions: "metadata",
  tasks: {
    turnstile: { proxyless: "AntiTurnstileTaskProxyLess" },
    "cloudflare-challenge": { withProxy: "AntiCloudflareTask" },
    "recaptcha-v2": { proxyless: "ReCaptchaV2TaskProxyLess", withProxy: "ReCaptchaV2Task" },
    "image-text": { proxyless: "ImageToTextTask" },
  },
  recaptchaEnterprise: { proxyless: "ReCaptchaV2EnterpriseTaskProxyLess", withProxy: "ReCaptchaV2EnterpriseTask" },
  pricePer1000Cents: { turnstile: 120, "cloudflare-challenge": 120, "recaptcha-v2": 80, "image-text": 40 },
  recaptchaEnterprisePricePer1000Cents: 100,
  // https://www.capsolver.com/products/recaptchav2 on 2026-12-14: image recognition $0.4/1000 images.
  puzzle: { grid: { type: "ReCaptchaV2Classification", pricePer1000Cents: 40 } },
};

// Capzy disabled Arkose on 2026-12-02 and confirms no Turnstile or image price.
const CAPZY: CreateTaskProvider = {
  id: "capzy",
  label: "Capzy",
  baseUrl: "https://api.capzy.ai",
  pollMs: 2000,
  proxyFormat: "fields",
  turnstileOptions: "action-cdata",
  tasks: {
    turnstile: { proxyless: "AntiTurnstileTaskProxyLess", withProxy: "AntiTurnstileTask" },
    "cloudflare-challenge": { withProxy: "AntiCloudflareTask" },
    "recaptcha-v2": { proxyless: "ReCaptchaV2TaskProxyLess", withProxy: "ReCaptchaV2Task" },
    "image-text": { proxyless: "ImageToTextTask" },
  },
  recaptchaEnterprise: { proxyless: "ReCaptchaV2EnterpriseTaskProxyLess", withProxy: "ReCaptchaV2EnterpriseTask" },
  pricePer1000Cents: { "cloudflare-challenge": 120, "recaptcha-v2": 100 },
  reportIncorrect: "/reportIncorrectCaptcha",
};

const TWOCAPTCHA_TASKS: Pick<CreateTaskProvider, "tasks" | "recaptchaEnterprise"> = {
  tasks: {
    turnstile: { proxyless: "TurnstileTaskProxyless", withProxy: "TurnstileTask" },
    "recaptcha-v2": { proxyless: "RecaptchaV2TaskProxyless", withProxy: "RecaptchaV2Task" },
    arkose: { proxyless: "FunCaptchaTaskProxyless", withProxy: "FunCaptchaTask" },
    "image-text": { proxyless: "ImageToTextTask" },
  },
  recaptchaEnterprise: { proxyless: "RecaptchaV2EnterpriseTaskProxyless", withProxy: "RecaptchaV2EnterpriseTask" },
};

// 2Captcha lists EUR ranges; the estimate takes the low end of each range as cents.
const TWOCAPTCHA: CreateTaskProvider = {
  id: "2captcha",
  label: "2Captcha",
  baseUrl: "https://api.2captcha.com",
  pollMs: 5000,
  proxyFormat: "fields",
  turnstileOptions: "action-data",
  ...TWOCAPTCHA_TASKS,
  pricePer1000Cents: { turnstile: 140, "recaptcha-v2": 99, arkose: 140, "image-text": 50 },
  // https://2captcha.com/pricing on 2026-12-14: no grid row, so the grid price is 0; "Click captcha" €1.1.
  puzzle: { grid: { type: "GridTask", pricePer1000Cents: 0 }, point: { type: "CoordinatesTask", pricePer1000Cents: 110 } },
};

const ANTICAPTCHA: CreateTaskProvider = {
  id: "anticaptcha",
  label: "Anti-Captcha",
  baseUrl: "https://api.anti-captcha.com",
  pollMs: 5000,
  proxyFormat: "fields",
  turnstileOptions: "action-data",
  ...TWOCAPTCHA_TASKS,
  pricePer1000Cents: {},
  // https://anti-captcha.com/pricing on 2026-12-14: "Object Coordinates" $2 per 1000.
  puzzle: {
    grid: { type: "ImageToCoordinatesTask", pricePer1000Cents: 200 },
    point: { type: "ImageToCoordinatesTask", pricePer1000Cents: 200 },
  },
};

export const PROVIDER_REGISTRY: readonly CreateTaskProvider[] = Object.freeze([CAPSOLVER, CAPZY, TWOCAPTCHA, ANTICAPTCHA]);

export function providerEntry(id: ProviderId): CreateTaskProvider {
  const entry = PROVIDER_REGISTRY.find((candidate) => candidate.id === id);
  if (!entry) throw new Error(`no provider entry for ${id}; add one to PROVIDER_REGISTRY`);
  return entry;
}
