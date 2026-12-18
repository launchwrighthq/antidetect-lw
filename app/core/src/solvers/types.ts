// The internal interfaces of captcha solving (spec docs/specs/2026-12-02-captcha-solvers.md).
// The detector, the built-in solver, the provider adapter, the delivery code,
// the chain, the watcher, the routes and the MCP tools code against these.
// This file holds types only.

import type {
  Box,
  FrameId,
  ProviderId,
  SolveCaptchaResult,
  SolverEventInput,
  SolverEventsResponse,
  SolverId,
  SolverEntryMode,
  SolverEntryRef,
  SolverKind,
  SolverSettings,
  SolversResponse,
  SolverTestResponse,
  TabId,
} from "@antidetect/contracts";
import type { AutomationClient } from "@antidetect/engine-host";
import type { WarmupClock } from "../warmup/clock.ts";

/** Widget options the detector reads beside the site key (2.4). */
export interface ChallengeOptions {
  action?: string;
  cdata?: string;
  invisible?: boolean;
  enterprise?: boolean;
  dataS?: string;
  /** Arkose API subdomain, such as client-api.arkoselabs.com. */
  arkoseSubdomain?: string;
  arkoseBlob?: string;
}

/** One captcha the detector found on a tab. */
export interface Challenge {
  kind: SolverKind;
  tabId: TabId;
  /** The widget frame. On the Cloudflare challenge page it is the page's widget frame, absent until that widget loads. */
  frameId?: FrameId;
  /** Lower-case host of the top frame. */
  host: string;
  /** URL of the top frame, sent to a provider as websiteURL. */
  pageUrl: string;
  /** The site key or Arkose public key. */
  siteKey?: string;
  options: ChallengeOptions;
  /** The site recipe id of an image-text captcha, such as "facebook-text". */
  recipe?: string;
  /** Viewport box of the widget frame or the captcha image. */
  box?: Box;
}

/** The fixed upstream proxy of the launch, when it has one (2.7). */
export interface SolverProxy {
  scheme: "http" | "socks5";
  host: string;
  port: number;
  login?: string;
  /** Proxy password; never logged. */
  password?: string;
}

/** Log lines of the solver code; a line never holds a key, a token or a proxy password. */
export interface SolverLog {
  info(message: string): void;
  warn(message: string): void;
}

/** What a solver, the detector and the delivery code get for one tab. */
export interface SolverContext {
  automation: AutomationClient;
  tabId: TabId;
  profileId: string;
  /** Aborts when the watcher stops or the session ends. */
  signal: AbortSignal;
  /** Time source; tests pass createFakeClock. */
  clock: WarmupClock;
  /** Uniform random number in [0, 1); tests pass a seeded one. */
  random: () => number;
  /** The fixed upstream proxy, or undefined for a proxy script or no proxy. */
  proxy: SolverProxy | undefined;
  /** The profile's user agent, sent with a proxy task. */
  userAgent: string;
  /** The app-wide solver settings at the start of the run. */
  settings: SolverSettings;
  log: SolverLog;
}

/** The part of the context the detector needs. */
export type DetectContext = Pick<SolverContext, "automation" | "tabId" | "signal">;

/** Find the captchas on a tab now; an empty list means none (2.4). */
export type DetectFn = (ctx: DetectContext) => Promise<Challenge[]>;

/** The result of one solver try on one challenge. */
export interface SolveAttempt {
  /** solved after the success check passed, else failed. */
  outcome: "solved" | "failed";
  /** A provider error code such as ERROR_ZERO_BALANCE, or our own such as answer_timeout. */
  errorCode?: string;
  /** The price-list estimate of a paid try. */
  costCents?: number;
  solverId: SolverId;
}

/** Why the chain skips a solver for a challenge (2.5). */
export type SolverSkipReason = "off" | "kind" | "no-key" | "daily-cap" | "unavailable" | "no-proxy";

/** One link of the chain: the built-in solver or a provider. */
export interface Solver {
  id: SolverId;
  /** The mode of the chain entry this solver serves (puzzle mode spec D1). */
  mode: SolverEntryMode;
  /** True when a try costs provider credit. */
  paid: boolean;
  kinds: SolverKind[];
  /** true when the solver can take this challenge now, else the skip reason. */
  usable(challenge: Challenge, ctx: SolverContext): Promise<true | SolverSkipReason>;
  /** Run one try, including delivery and the success check. */
  attempt(challenge: Challenge, ctx: SolverContext): Promise<SolveAttempt>;
}

/** The task type names of one kind at a provider; an absent name means no such task. */
export interface ProviderTaskTypes {
  proxyless?: string;
  withProxy?: string;
}

/** One createTask provider of the registry (2.7, D12). */
export interface ProviderEntry {
  id: ProviderId;
  label: string;
  /** API base URL without a trailing slash. */
  baseUrl: string;
  /** getTaskResult polling interval in ms. */
  pollMs: number;
  /** capsolver-string: proxy "http:host:port:login:password"; fields: proxyType, proxyAddress and the rest. */
  proxyFormat: "capsolver-string" | "fields";
  /** Turnstile option fields: metadata.action and metadata.cdata, action and cdata, or action and data. */
  turnstileOptions: "metadata" | "action-cdata" | "action-data";
  tasks: Partial<Record<SolverKind, ProviderTaskTypes>>;
  /** Price per 1000 solves in cents, per kind, for the cost estimate. */
  pricePer1000Cents: Partial<Record<SolverKind, number>>;
  /** Path of the wrong-answer report call, such as /reportIncorrectCaptcha. */
  reportIncorrect?: string;
}

/** The solution fields of a ready provider task. */
export interface ProviderAnswer {
  token?: string;
  gRecaptchaResponse?: string;
  text?: string;
  /** Cookies of a Cloudflare challenge answer, such as cf_clearance. */
  cookies?: Record<string, string>;
  userAgent?: string;
}

/** Puts an answer on the page and checks the result (2.8). */
export interface AnswerDelivery {
  /** Deliver a provider answer to the challenge in the page's main world. */
  deliverToken(challenge: Challenge, answer: ProviderAnswer, ctx: SolverContext): Promise<void>;
  /** Wait for the success signal of the kind; sinceMs is the clock time the try began. */
  checkSuccess(challenge: Challenge, ctx: SolverContext, sinceMs: number): Promise<boolean>;
}

/** Writes solver_events rows. */
export interface SolverEventsSink {
  /** Record one attempt or one logged captcha. */
  record(event: SolverEventInput): void;
}

/** A challenge with the solvers that can take it now. */
export interface CoveredChallenge extends Challenge {
  /** The ids of the usable entries, each once, in chain order; empty when none covers the challenge. */
  coveredBy: SolverId[];
  /** The usable entries in chain order. */
  covering: SolverEntryRef[];
}

/** The key state of one provider. */
export interface SolverKeyState {
  id: ProviderId;
  /** True when the secret store holds a non-empty key. */
  set: boolean;
}

/** The solver surface of the HTTP routes and the MCP tools (2.11, 2.12). */
export interface SolverService {
  /** The stored settings, or the defaults of 2.2 when none are stored. */
  getSettings(): SolverSettings;
  /** Merge and save a patch; throws SolverSettingsError naming the field. */
  updateSettings(patch: unknown): SolverSettings;
  /** The body of GET /api/solvers. */
  view(): Promise<SolversResponse>;
  /** The challenges on a tab now, with their covering solvers. */
  state(profileId: string, tabId: TabId): Promise<CoveredChallenge[]>;
  /** Run the chain once on the tab, also when automatic solving is off. */
  solveNow(profileId: string, tabId: TabId, timeoutMs: number): Promise<SolveCaptchaResult>;
  /** The newest solver_events rows and today's counts. */
  events(limit: number, profileId?: string): SolverEventsResponse;
  /** Call getBalance of a provider. */
  testProvider(id: ProviderId): Promise<SolverTestResponse>;
  /** Save a provider key in the secret store. */
  setKey(id: ProviderId, value: string): Promise<void>;
  /** Remove a provider key. */
  removeKey(id: ProviderId): Promise<void>;
  /** The key state of every provider; never a value. */
  keyState(): Promise<SolverKeyState[]>;
}
