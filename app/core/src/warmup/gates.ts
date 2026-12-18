// The gates of profile-warmup spec 2.8, in table order: proxy, exit,
// geography, list, display, self-test and one plan. Plan creation and /check
// run every gate. A session runs the first five; for a provider or script
// proxy the runner checks the lease exit after the launch (leaseExitVerdict).

import type { WarmupGateCode, WarmupPlanSettings, WarmupSiteList, WarmupVerdict } from "@antidetect/contracts";
import type { ProxyCheckResult } from "../dto.ts";
import type { SelfTestStore } from "../selfTestStore.ts";
import { readProfileContext, type ProfileContextDeps, type WarmupProfileContext } from "./profileContext.ts";
import { GLOBAL_COUNTRY } from "./siteLists.ts";

export type GatePhase = "create" | "session";

export interface GateSiteLists {
  get(id: string): WarmupSiteList | null;
  // The built-in and user lists of one country.
  forCountry(country: string): WarmupSiteList[];
}

export interface GateDeps extends ProfileContextDeps {
  siteLists: GateSiteLists;
  checkProfileProxy(profileId: string): Promise<ProxyCheckResult>;
  selfTest: Pick<SelfTestStore, "latest" | "run">;
  // The reason a hidden launch of the profile cannot run on this host, or null
  // when it can (agent-display spec 2.8).
  hiddenDisplayGap(profileId: string): Promise<string | null> | string | null;
  activePlanIdForProfile(profileId: string): string | null;
}

export interface GatePlan {
  settings: WarmupPlanSettings;
}

interface Refusal {
  code: WarmupGateCode;
  message: string;
}

interface GateRun {
  deps: GateDeps;
  ctx: WarmupProfileContext;
  plan: GatePlan;
  phase: GatePhase;
  exitCountry: string | null;
}

type Gate = (run: GateRun) => Promise<Refusal | null> | Refusal | null;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isLeasedProxy(ctx: WarmupProfileContext): boolean {
  return ctx.proxy.kind === "provider" || ctx.proxy.kind === "script";
}

function proxyGate({ ctx }: GateRun): Refusal | null {
  if (ctx.proxy.tor) return { code: "tor_unsupported", message: "a TOR exit changes country, so warm-up cannot hold its geography" };
  if (ctx.proxy.kind === "none") return { code: "no_proxy", message: "the profile has no proxy; warm-up on the own IP binds cookies to the wrong address" };
  return null;
}

// A static proxy gets a fresh check. A provider or script proxy shows the
// stored lease country here, and the session gate reads the new lease.
async function exitGate(run: GateRun): Promise<Refusal | null> {
  const { ctx, deps } = run;
  if (isLeasedProxy(ctx)) {
    run.exitCountry = run.phase === "create" ? ctx.proxy.storedLeaseCountry : null;
    return null;
  }
  let check: ProxyCheckResult;
  try {
    check = await deps.checkProfileProxy(ctx.profile.id);
  } catch (error) {
    return { code: "proxy_failed", message: `the proxy check failed: ${messageOf(error)}` };
  }
  if (!check.reachable) return { code: "proxy_failed", message: `the proxy check did not reach the exit: ${check.error ?? "no reason given"}` };
  run.exitCountry = check.country;
  return null;
}

function planLists(run: GateRun): Array<Pick<WarmupSiteList, "id" | "country"> | { id: string; country: null }> {
  return run.plan.settings.siteListIds.map((id) => run.deps.siteLists.get(id) ?? { id, country: null });
}

export function exitMismatch(ctx: WarmupProfileContext, exitCountry: string | null): Refusal | null {
  if (exitCountry === null || exitCountry === ctx.localeCountry) return null;
  return { code: "geo_mismatch", message: `the proxy exit is in ${exitCountry}, the locale is in ${ctx.localeCountry ?? "no country"}` };
}

function geographyGate(run: GateRun): Refusal | null {
  const exit = exitMismatch(run.ctx, run.exitCountry);
  if (exit) return exit;
  const foreign = planLists(run).find((list) => list.country !== null && list.country !== GLOBAL_COUNTRY && list.country !== run.ctx.localeCountry);
  if (!foreign) return null;
  return { code: "geo_mismatch", message: `site list ${foreign.id} is for ${foreign.country}, the locale is in ${run.ctx.localeCountry ?? "no country"}` };
}

function listGate(run: GateRun): Refusal | null {
  const unknown = planLists(run).find((list) => list.country === null);
  if (unknown) return { code: "no_site_list", message: `site list ${unknown.id} does not exist` };
  const country = run.ctx.localeCountry;
  if (country === null) return { code: "no_site_list", message: "the profile has no locale, so no country site list applies" };
  const own = planLists(run).some((list) => list.country === country) || run.deps.siteLists.forCountry(country).length > 0;
  return own ? null : { code: "no_site_list", message: `no site list exists for ${country}` };
}

async function displayGate({ deps, plan, ctx }: GateRun): Promise<Refusal | null> {
  if (plan.settings.display !== "hidden") return null;
  const gap = await deps.hiddenDisplayGap(ctx.profile.id);
  return gap === null ? null : { code: "display_unavailable", message: gap };
}

async function selfTestGate({ deps, ctx, phase }: GateRun): Promise<Refusal | null> {
  if (phase !== "create") return null;
  const run = deps.selfTest.latest(ctx.profile.id) ?? (await deps.selfTest.run(ctx.profile.id));
  const failed = run.sites.find((site) => site.verdict !== "pass");
  if (!failed) return null;
  return { code: "self_test_failed", message: `the self-test config check failed: ${failed.failingSignal ?? failed.verdict}` };
}

function onePlanGate({ deps, ctx, phase }: GateRun): Refusal | null {
  if (phase !== "create") return null;
  const planId = deps.activePlanIdForProfile(ctx.profile.id);
  return planId === null ? null : { code: "already_warming", message: `the profile is in active warm-up plan ${planId}` };
}

const GATES: readonly Gate[] = [proxyGate, exitGate, geographyGate, listGate, displayGate, selfTestGate, onePlanGate];

export async function checkGates(deps: GateDeps, profileId: string, plan: GatePlan, phase: GatePhase): Promise<WarmupVerdict> {
  const ctx = await readProfileContext(deps, profileId);
  const run: GateRun = { deps, ctx, plan, phase, exitCountry: null };
  for (const gate of GATES) {
    const refusal = await gate(run);
    if (refusal) return verdict(run, refusal);
  }
  return verdict(run, null);
}

function verdict(run: GateRun, refusal: Refusal | null): WarmupVerdict {
  const base = { profileId: run.ctx.profile.id, localeCountry: run.ctx.localeCountry, exitCountry: run.exitCountry };
  return refusal ? { ...base, ok: false, code: refusal.code, message: refusal.message } : { ...base, ok: true };
}

// The session gate of a provider or script proxy, after the launch and before
// the first navigation (2.8). exitCountry is the country of the new lease.
export function leaseExitVerdict(ctx: WarmupProfileContext, exitCountry: string | null): WarmupVerdict {
  const base = { profileId: ctx.profile.id, localeCountry: ctx.localeCountry, exitCountry };
  const refusal = exitMismatch(ctx, exitCountry);
  return refusal ? { ...base, ok: false, code: refusal.code, message: refusal.message } : { ...base, ok: true };
}
