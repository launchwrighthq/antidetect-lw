// The words and number formats of the Solvers tab (captcha-solvers spec 2.10).

import { SOLVER_ENTRIES, type SolverDayCounts, type SolverEntryMode, type SolverId, type SolverKind, type SolverOutcome, type SolverView } from "@antidetect/contracts";
import type { Tone } from "../../ui/layout.tsx";

// The short name of a kind, for a chip or a table cell.
export const KIND_LABELS: Readonly<Record<SolverKind, string>> = {
  turnstile: "Turnstile",
  "cloudflare-challenge": "Cloudflare challenge",
  "recaptcha-v2": "reCAPTCHA v2",
  arkose: "Arkose",
  "image-text": "Image text",
  hcaptcha: "hCaptcha",
  "recaptcha-v3": "reCAPTCHA v3",
  "aws-waf": "AWS WAF",
  geetest: "GeeTest",
  datadome: "DataDome",
};

// The row name of a kind in the Captcha types section, where it differs from the short name.
export const KIND_ROW_LABELS: Partial<Record<SolverKind, string>> = {
  "cloudflare-challenge": "Cloudflare challenge page",
  "image-text": "Image text captcha",
};

// The text after the solver names of a kind (spec 2.4).
export const KIND_NOTES: Partial<Record<SolverKind, string>> = {
  "recaptcha-v2": "Checkbox, invisible, Enterprise.",
  "image-text": "On pages of a site recipe.",
};

// The chip of a chain entry's mode (puzzle mode spec 2.9, D10).
export const MODE_LABELS: Readonly<Record<SolverEntryMode, string>> = { puzzle: "Puzzle", token: "Token" };
export const MODE_TONES: Readonly<Record<SolverEntryMode, Tone>> = { puzzle: "ok", token: "neutral" };

// The name of one chain entry in a control label. A service with two entries adds the mode,
// such as "CapSolver puzzle", so the two rows get different names.
export function entryName(solver: Pick<SolverView, "id" | "mode" | "label">): string {
  const entries = SOLVER_ENTRIES.filter((entry) => entry.id === solver.id).length;
  return entries > 1 ? `${solver.label} ${solver.mode}` : solver.label;
}

export const OUTCOME_LABELS: Readonly<Record<SolverOutcome, string>> = {
  solved: "solved",
  failed: "failed",
  gone: "gone",
  skipped: "skipped",
  "no-solver": "no solver",
};

export const OUTCOME_TONES: Readonly<Record<SolverOutcome, Tone>> = {
  solved: "ok",
  failed: "danger",
  gone: "neutral",
  skipped: "neutral",
  "no-solver": "neutral",
};

// The solvers of the chain that cover a kind, in chain order.
export function coveringSolvers(kind: SolverKind, solvers: readonly SolverView[]): SolverView[] {
  return solvers.filter((solver) => solver.kinds.includes(kind));
}

export function kindDescription(kind: SolverKind, solvers: readonly SolverView[]): string {
  // A service with two covering entries is named once.
  const names = [...new Set(coveringSolvers(kind, solvers).map((solver) => solver.label))];
  if (names.length === 0) return "Detected and logged.";
  const lead = names.length === 1 ? `${names[0]} only.` : `${names.join(", ")}.`;
  const note = KIND_NOTES[kind];
  return note ? `${lead} ${note}` : lead;
}

// The estimated cost in US cents as dollars. A cost under one cent is not shown as $0.00.
export function costText(cents: number): string {
  if (cents > 0 && cents < 1) return "under $0.01";
  return `about $${(cents / 100).toFixed(2)}`;
}

export function todayLine(today: SolverDayCounts): string {
  const cap = today.paidCap === null ? "" : ` of ${today.paidCap}`;
  return `Today: ${today.solved} solved, ${today.failed} failed, ${today.paid} paid${cap}, ${costText(today.costCents)}.`;
}

// The vision solvers call a model API, which has no balance to read (vision spec D7).
const NO_BALANCE_SOLVERS: ReadonlySet<SolverId> = new Set<SolverId>(["claude-vision", "openai-vision"]);

// The balance cell of a paid solver with no balance on record.
export function noBalanceHint(solver: Pick<SolverView, "id" | "keySet">): string {
  if (NO_BALANCE_SOLVERS.has(solver.id)) return solver.keySet ? "Press Test to check the key" : "Set a key to use it";
  return solver.keySet ? "Press Test to read the balance" : "Set a key to read the balance";
}

export function balanceText(amount: number, currency: string): string {
  if (!/^[A-Z]{3}$/.test(currency)) return `${amount.toFixed(2)} ${currency}`;
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
}

export function durationText(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

// The local wall-clock time of an event, such as 14:32:08.
export function timeText(at: string): string {
  return new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
