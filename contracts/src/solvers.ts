// Captcha solvers (spec docs/specs/2026-12-02-captcha-solvers.md): the kind and
// solver ids, the app-wide settings of 2.2 with their defaults and ranges, the
// settings validator (R3), the solver_events row (2.9) and the HTTP and tool
// shapes of 2.11 and 2.12. Every time is ISO 8601 UTC text.

export const SOLVER_KINDS = [
  "turnstile",
  "cloudflare-challenge",
  "recaptcha-v2",
  "arkose",
  "image-text",
  "hcaptcha",
  "recaptcha-v3",
  "aws-waf",
  "geetest",
  "datadome",
] as const;
export type SolverKind = (typeof SOLVER_KINDS)[number];

// The kinds a solver can take (D7; hcaptcha through the vision solvers of the
// vision captcha solver spec, D1). The other kinds are detected and logged as no-solver.
export const SOLVABLE_KINDS: readonly SolverKind[] = ["turnstile", "cloudflare-challenge", "recaptcha-v2", "arkose", "image-text", "hcaptcha"];

export const SOLVER_IDS = ["builtin", "capsolver", "capzy", "2captcha", "anticaptcha", "claude-vision", "openai-vision"] as const;
export type SolverId = (typeof SOLVER_IDS)[number];
export type ProviderId = Exclude<SolverId, "builtin">;

export const PROVIDER_IDS: readonly ProviderId[] = ["capsolver", "capzy", "2captcha", "anticaptcha", "claude-vision", "openai-vision"];

export const SOLVER_LABELS: Readonly<Record<SolverId, string>> = Object.freeze({
  builtin: "Built-in",
  capsolver: "CapSolver",
  capzy: "Capzy",
  "2captcha": "2Captcha",
  anticaptcha: "Anti-Captcha",
  "claude-vision": "Claude vision",
  "openai-vision": "OpenAI vision",
});

// The secret store name of a provider's API key (D8).
export function solverKeyName(id: ProviderId): string {
  return `solver-key/${id}`;
}

// profile_options.solver_mode: follow the master switch, or force solving on or off (D1).
export const SOLVER_MODES = ["inherit", "on", "off"] as const;
export type SolverMode = (typeof SOLVER_MODES)[number];

export function isSolverMode(value: unknown): value is SolverMode {
  return (SOLVER_MODES as readonly unknown[]).includes(value);
}

// Whether a profile in this mode gets a watcher (2.3, 3.3 "Profile mode").
export function solvingOnFor(mode: SolverMode, settings: Pick<SolverSettings, "enabled">): boolean {
  return mode === "inherit" ? settings.enabled : mode === "on";
}

// How a chain entry uses its solver (captcha puzzle mode spec D1): token asks a
// service for a token, puzzle clicks the puzzle in the profile's browser.
export const SOLVER_ENTRY_MODES = ["token", "puzzle"] as const;
export type SolverEntryMode = (typeof SOLVER_ENTRY_MODES)[number];

export interface SolverEntryRef {
  id: SolverId;
  mode: SolverEntryMode;
}

// Every valid chain entry, in the default chain order (puzzle mode spec 2.2, D2).
export const SOLVER_ENTRIES: readonly SolverEntryRef[] = Object.freeze([
  { id: "builtin", mode: "puzzle" },
  { id: "claude-vision", mode: "puzzle" },
  { id: "openai-vision", mode: "puzzle" },
  { id: "capsolver", mode: "puzzle" },
  { id: "2captcha", mode: "puzzle" },
  { id: "anticaptcha", mode: "puzzle" },
  { id: "capsolver", mode: "token" },
  { id: "capzy", mode: "token" },
  { id: "2captcha", mode: "token" },
  { id: "anticaptcha", mode: "token" },
] as const);

// The text form of an entry, such as capsolver:puzzle, for messages and map keys.
export function solverEntryKey(entry: SolverEntryRef): string {
  return `${entry.id}:${entry.mode}`;
}

export function isSolverEntry(id: unknown, mode: unknown): boolean {
  return SOLVER_ENTRIES.some((entry) => entry.id === id && entry.mode === mode);
}

// The mode an entry saved before modes existed gets: puzzle for Built-in and the vision solvers.
export function legacyEntryMode(id: SolverId): SolverEntryMode {
  return SOLVER_ENTRIES.some((entry) => entry.id === id && entry.mode === "token") ? "token" : "puzzle";
}

export interface SolverChainEntry extends SolverEntryRef {
  enabled: boolean;
}

export interface SolverSettings {
  // The master switch "Solve captchas automatically".
  enabled: boolean;
  // Every entry of SOLVER_ENTRIES once, in chain order.
  chain: SolverChainEntry[];
  solveThroughProxy: boolean;
  kinds: Record<SolverKind, boolean>;
  attemptsPerSolver: number;
  attemptsPerCaptcha: number;
  answerTimeoutSeconds: number;
  // The random wait from detection to the first action is drawn from this range (D13).
  delayMinSeconds: number;
  delayMaxSeconds: number;
  waitBetweenAttemptsSeconds: number;
  // Paid solves across all providers per local day. null is no limit, 0 turns paid solving off.
  paidSolvesPerDay: number | null;
  retryPauseMinutes: number;
  submitImageCaptchas: boolean;
  // Lower-case hosts; each one also matches its subdomains.
  excludedHosts: string[];
}

function allKinds(on: boolean): Record<SolverKind, boolean> {
  return Object.fromEntries(SOLVER_KINDS.map((kind) => [kind, on])) as Record<SolverKind, boolean>;
}

// Every kind starts on, so an unsupported kind logs no-solver rather than skipped (D7).
export const DEFAULT_SOLVER_SETTINGS: Readonly<SolverSettings> = Object.freeze({
  enabled: true,
  chain: SOLVER_ENTRIES.map(({ id, mode }) => ({ id, mode, enabled: true })),
  solveThroughProxy: true,
  kinds: allKinds(true),
  attemptsPerSolver: 2,
  attemptsPerCaptcha: 4,
  answerTimeoutSeconds: 120,
  delayMinSeconds: 1.5,
  delayMaxSeconds: 4,
  waitBetweenAttemptsSeconds: 3,
  paidSolvesPerDay: null,
  retryPauseMinutes: 10,
  submitImageCaptchas: true,
  excludedHosts: [],
});

export function defaultSolverSettings(): SolverSettings {
  return structuredClone(DEFAULT_SOLVER_SETTINGS) as SolverSettings;
}

type NumberField =
  | "attemptsPerSolver"
  | "attemptsPerCaptcha"
  | "answerTimeoutSeconds"
  | "delayMinSeconds"
  | "delayMaxSeconds"
  | "waitBetweenAttemptsSeconds"
  | "retryPauseMinutes";

interface NumberRange {
  min: number;
  max: number;
  integer: boolean;
}

export const SOLVER_SETTING_RANGES: Readonly<Record<NumberField | "paidSolvesPerDay", NumberRange>> = Object.freeze({
  attemptsPerSolver: { min: 1, max: 5, integer: true },
  attemptsPerCaptcha: { min: 1, max: 10, integer: true },
  answerTimeoutSeconds: { min: 30, max: 300, integer: true },
  delayMinSeconds: { min: 0, max: 30, integer: false },
  delayMaxSeconds: { min: 0, max: 30, integer: false },
  waitBetweenAttemptsSeconds: { min: 0, max: 60, integer: false },
  retryPauseMinutes: { min: 1, max: 120, integer: true },
  paidSolvesPerDay: { min: 0, max: 100000, integer: true },
});

export const MAX_EXCLUDED_HOSTS = 500;

const HOST_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;
const BOOLEAN_FIELDS = ["enabled", "solveThroughProxy", "submitImageCaptchas"] as const;
const SETTING_FIELDS = new Set<string>(Object.keys(DEFAULT_SOLVER_SETTINGS));

export type SolverSettingsValidation = { ok: true; settings: SolverSettings } | { ok: false; field: string; message: string };

// A settings change the core refuses. field names the offending setting, such as
// attemptsPerSolver or kinds.turnstile, for the 400 body of PATCH /api/solvers.
export class SolverSettingsError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "SolverSettingsError";
    this.field = field;
  }
}

function refuse(field: string, message: string): SolverSettingsValidation {
  return { ok: false, field, message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rangeText(range: NumberRange): string {
  return `${range.integer ? "a whole number" : "a number"} from ${range.min} to ${range.max}`;
}

function inRange(value: unknown, range: NumberRange): boolean {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (range.integer && !Number.isInteger(value)) return false;
  return value >= range.min && value <= range.max;
}

function checkChain(value: unknown): string | null {
  if (!Array.isArray(value)) return "chain must be a list of { id, mode, enabled } entries";
  const seen = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.mode !== "string" || typeof entry.enabled !== "boolean") {
      return "each chain entry must be { id: <solver id>, mode: token or puzzle, enabled: true or false }";
    }
    const key = `${entry.id}:${entry.mode}`;
    if (!isSolverEntry(entry.id, entry.mode)) return `chain entry ${key} is not a solver entry`;
    if (seen.has(key)) return `chain lists ${key} twice`;
    seen.add(key);
  }
  const missing = SOLVER_ENTRIES.map(solverEntryKey).filter((key) => !seen.has(key));
  return missing.length > 0 ? `chain misses ${missing.join(", ")}` : null;
}

function mergeKinds(current: Record<SolverKind, boolean>, patch: unknown): SolverSettingsValidation | Record<SolverKind, boolean> {
  if (!isRecord(patch)) return refuse("kinds", "kinds must be an object of kind to true or false");
  const kinds = { ...current };
  for (const [kind, on] of Object.entries(patch)) {
    if (!(SOLVER_KINDS as readonly string[]).includes(kind)) return refuse(`kinds.${kind}`, `${kind} is not a captcha kind`);
    if (typeof on !== "boolean") return refuse(`kinds.${kind}`, `kinds.${kind} must be true or false`);
    kinds[kind as SolverKind] = on;
  }
  return kinds;
}

function normalizeHosts(value: unknown): SolverSettingsValidation | string[] {
  if (!Array.isArray(value) || value.length > MAX_EXCLUDED_HOSTS) {
    return refuse("excludedHosts", `excludedHosts must be a list of at most ${MAX_EXCLUDED_HOSTS} hosts`);
  }
  const hosts: string[] = [];
  for (const entry of value) {
    const host = typeof entry === "string" ? entry.trim().toLowerCase() : "";
    if (!HOST_PATTERN.test(host)) return refuse("excludedHosts", `${JSON.stringify(entry)} is not a host such as example.com`);
    if (!hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

function checkScalars(next: Record<string, unknown>): SolverSettingsValidation | null {
  for (const field of BOOLEAN_FIELDS) {
    if (typeof next[field] !== "boolean") return refuse(field, `${field} must be true or false`);
  }
  for (const [field, range] of Object.entries(SOLVER_SETTING_RANGES)) {
    const value = next[field];
    if (field === "paidSolvesPerDay" && value === null) continue;
    if (!inRange(value, range)) {
      const empty = field === "paidSolvesPerDay" ? ", or null for no limit" : "";
      return refuse(field, `${field} must be ${rangeText(range)}${empty}; got ${JSON.stringify(value)}`);
    }
  }
  if ((next.delayMinSeconds as number) > (next.delayMaxSeconds as number)) {
    return refuse("delayMinSeconds", "delayMinSeconds must not be greater than delayMaxSeconds");
  }
  return null;
}

// Apply a partial settings object on top of current and check the result against
// the ranges of 2.2. An unknown field is refused. A kinds patch changes only the
// kinds it names. The stored settings read through this with DEFAULT as current.
export function mergeSolverSettings(current: SolverSettings, patch: unknown): SolverSettingsValidation {
  if (!isRecord(patch)) return refuse("settings", "the solver settings must be a JSON object");
  const unknown = Object.keys(patch).find((field) => !SETTING_FIELDS.has(field));
  if (unknown !== undefined) return refuse(unknown, `${unknown} is not a solver setting`);
  const next: Record<string, unknown> = { ...structuredClone(current), ...patch };
  if (patch.kinds !== undefined) {
    const kinds = mergeKinds(current.kinds, patch.kinds);
    if ("ok" in kinds) return kinds;
    next.kinds = kinds;
  }
  const chainError = checkChain(next.chain);
  if (chainError) return refuse("chain", chainError);
  next.chain = (next.chain as SolverChainEntry[]).map(({ id, mode, enabled }) => ({ id, mode, enabled }));
  const hosts = normalizeHosts(next.excludedHosts);
  if (!Array.isArray(hosts)) return hosts;
  next.excludedHosts = hosts;
  return checkScalars(next) ?? { ok: true, settings: next as unknown as SolverSettings };
}

export const SOLVER_OUTCOMES = ["solved", "failed", "gone", "skipped", "no-solver"] as const;
export type SolverOutcome = (typeof SOLVER_OUTCOMES)[number];

// One row of solver_events (2.9). solverId is null when no solver took the captcha.
export interface SolverEvent {
  id: number;
  profileId: string;
  tabId: string;
  at: string;
  host: string;
  kind: SolverKind;
  solverId: SolverId | null;
  // The mode of the chain entry that ran, null when no solver took the captcha or the row predates modes.
  mode: SolverEntryMode | null;
  // 1 for the first try of the challenge, 0 when no try ran.
  attempt: number;
  outcome: SolverOutcome;
  errorCode: string | null;
  durationMs: number;
  // The estimate from the provider's price list; 0 for a free solver.
  costCents: number;
}

export type SolverEventInput = Omit<SolverEvent, "id">;

export interface SolverBalance {
  amount: number;
  currency: string;
  checkedAt: string;
}

// One chain entry of GET /api/solvers, in chain order.
export interface SolverView {
  id: SolverId;
  mode: SolverEntryMode;
  label: string;
  paid: boolean;
  kinds: SolverKind[];
  enabled: boolean;
  // Always false for builtin, which needs no key.
  keySet: boolean;
  lastBalance: SolverBalance | null;
  // The provider error code that made the solver unavailable (2.5), or null.
  unavailable: string | null;
}

export interface SolversResponse {
  settings: SolverSettings;
  solvers: SolverView[];
  // Running profiles that get no watcher because they lack the automation endpoint (2.3).
  noEndpointProfileIds: string[];
}

export interface SolverKeyRequest {
  value: string;
}

// balance is null when the key works and the vendor has no balance call, as a model API.
export type SolverTestResponse = { ok: true; balance: SolverBalance | null } | { ok: false; errorCode: string; message: string };

// Today's totals since local midnight, for the header line of the tab (2.10).
export interface SolverDayCounts {
  solved: number;
  failed: number;
  paid: number;
  costCents: number;
  paidCap: number | null;
}

export interface SolverEventsResponse {
  events: SolverEvent[];
  today: SolverDayCounts;
}

// One challenge of the captcha_state tool (2.11).
export interface CaptchaStateEntry {
  kind: SolverKind;
  frameId: string | null;
  host: string;
  siteKey: string | null;
  // The ids of the usable entries, each once, in chain order; empty means none covers it.
  coveredBy: SolverId[];
  // The usable entries in chain order.
  covering: SolverEntryRef[];
}

export interface CaptchaStateResult {
  challenges: CaptchaStateEntry[];
}

// The result of the solve_captcha tool and of one chain run (2.11).
export interface SolveCaptchaResult {
  outcome: SolverOutcome;
  kind: SolverKind | null;
  solverId: SolverId | null;
  mode: SolverEntryMode | null;
  attempts: number;
  errorCode: string | null;
}
