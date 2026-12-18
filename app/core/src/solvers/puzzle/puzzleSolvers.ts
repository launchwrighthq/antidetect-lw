// The puzzle entries of the chain (captcha puzzle mode spec 2.3, 2.8, D3, D9):
// each link pairs a widget driver with the answer source of one service. A link
// reads its key per try, keeps the service marks in the shared ServiceState,
// rounds the fractional cost of its asks up to whole cents, and keeps its own
// mark of a refused task type.

import type { ProviderId, SolverBalance, SolverKind } from "@antidetect/contracts";
import { EngineCallError } from "@antidetect/engine-host";
import { SOLVER_ERROR_CODE, StoppedTryError } from "../chain.ts";
import { getBalance } from "../providers/createTaskAdapter.ts";
import { createPostJson, type PostJson } from "../providers/postJson.ts";
import { ProviderError, providerNextStep, redact } from "../providers/providerErrors.ts";
import { createProviderGridSource, createProviderPointSource } from "../providers/puzzleSources.ts";
import type { CreateTaskProvider } from "../providers/registry.ts";
import type { ServiceState } from "../serviceState.ts";
import type { ProviderLink } from "../solverService.ts";
import type { Challenge, SolveAttempt, SolverContext } from "../types.ts";
import { createClaudeVisionModel } from "../vision/claudeVision.ts";
import { createOpenAiVisionModel } from "../vision/openaiVision.ts";
import { driveHcaptcha } from "../vision/roundDriver.ts";
import { createVisionGridSource, PaidAnswerError } from "../vision/visionGridSource.ts";
import type { VisionModel, VisionSolverId } from "../vision/visionModel.ts";
import { driveHcaptchaPoints } from "./hcaptchaPoints.ts";
import { driveRecaptchaGrid } from "./recaptchaDriver.ts";
import type { GridAnswerSource, PuzzleTally } from "./types.ts";

export interface PuzzleSolversDeps {
  readKey(id: ProviderId): Promise<string | null>;
  states: ReadonlyMap<ProviderId, ServiceState>;
  entries: readonly CreateTaskProvider[];
  http?: PostJson;
  /** A test passes fake models; absent, the vendor SDK clients run. */
  models?: Partial<Record<VisionSolverId, VisionModel>>;
}

type HcaptchaTry = (challenge: Challenge, ctx: SolverContext, key: string, tally: PuzzleTally) => Promise<string | undefined>;

// What one service brings to its puzzle link: an absent part means the link lacks that kind.
interface PuzzleService {
  id: ProviderId;
  grid?: (key: string) => GridAnswerSource;
  hcaptcha?: HcaptchaTry;
  balance(key: string, signal: AbortSignal): Promise<SolverBalance | null>;
}

// Every provider of version 1 reports its balance in US dollars.
const BALANCE_CURRENCY = "USD";

function visionService(id: VisionSolverId, model: VisionModel): PuzzleService {
  return {
    id,
    grid: (key) => createVisionGridSource(model, key),
    hcaptcha: (challenge, ctx, key, tally) => driveHcaptcha(challenge, ctx, { solverId: id, model, key }, tally),
    // D7 of the vision spec: a model list proves the key; a model API has no balance.
    async balance(key, signal) {
      await model.listModels(key, signal);
      return null;
    },
  };
}

function requireSource<T>(source: T | undefined, entry: CreateTaskProvider, what: string): T {
  if (source === undefined) throw new Error(`${entry.id}: the registry entry has no ${what} task`);
  return source;
}

function providerService(entry: CreateTaskProvider, http: PostJson): PuzzleService {
  const service: PuzzleService = {
    id: entry.id,
    async balance(key, signal) {
      const amount = await getBalance(entry, key, http, signal);
      return { amount, currency: BALANCE_CURRENCY, checkedAt: new Date().toISOString() };
    },
  };
  if (entry.puzzle?.grid) service.grid = (key) => requireSource(createProviderGridSource(entry, key, http), entry, "grid");
  if (entry.puzzle?.point) {
    service.hcaptcha = (challenge, ctx, key, tally) => driveHcaptchaPoints(challenge, ctx, requireSource(createProviderPointSource(entry, key, http), entry, "point"), tally);
  }
  return service;
}

function requireState(states: ReadonlyMap<ProviderId, ServiceState>, id: ProviderId): ServiceState {
  const state = states.get(id);
  if (!state) throw new Error(`no service state for ${id}; createPuzzleSolvers needs one per service`);
  return state;
}

function serviceKinds(service: PuzzleService): SolverKind[] {
  return [...(service.grid ? (["recaptcha-v2"] as const) : []), ...(service.hcaptcha ? (["hcaptcha"] as const) : [])];
}

function createPuzzleLink(service: PuzzleService, state: ServiceState, readKey: () => Promise<string | null>): ProviderLink {
  const { id } = service;
  const kinds = serviceKinds(service);
  // A refused task type marks only this entry (2.8), until restart.
  const refusedKinds = new Set<SolverKind>();

  // The error code of a failed try. The try keeps its spent cost, so every
  // error ends it with a code; a stop goes up with the cost (StoppedTryError).
  function errorCodeOf(error: unknown, challenge: Challenge, ctx: SolverContext, key: string, tally: PuzzleTally): string {
    if (error instanceof PaidAnswerError) tally.cents += error.costCents;
    const costCents = Math.ceil(tally.cents);
    if (ctx.signal.aborted) throw costCents > 0 ? new StoppedTryError(costCents, error) : error;
    if (error instanceof ProviderError) {
      state.noteError(error.code, key, ctx.clock.now().getTime());
      if (providerNextStep(error.code) === "task-refused") refusedKinds.add(challenge.kind);
      ctx.log.warn(`${id} puzzle: ${redact(error.message, [key])}`);
      return error.code;
    }
    if (error instanceof EngineCallError) {
      ctx.log.warn(`${id} puzzle: the engine refused a step on ${ctx.tabId} with ${error.code}: ${error.message}`);
      return error.code;
    }
    ctx.log.warn(`${id} puzzle: the try on ${ctx.tabId} threw: ${redact(error instanceof Error ? error.message : String(error), [key])}`);
    return SOLVER_ERROR_CODE;
  }

  function drive(challenge: Challenge, ctx: SolverContext, key: string, tally: PuzzleTally): Promise<string | undefined> {
    if (challenge.kind === "recaptcha-v2" && service.grid) return driveRecaptchaGrid(challenge, ctx, service.grid(key), tally);
    if (challenge.kind === "hcaptcha" && service.hcaptcha) return service.hcaptcha(challenge, ctx, key, tally);
    throw new Error(`${id} puzzle cannot take the ${challenge.kind} kind`);
  }

  return {
    id,
    mode: "puzzle",
    paid: true,
    kinds,

    async usable(challenge, ctx) {
      if (!kinds.includes(challenge.kind) || refusedKinds.has(challenge.kind)) return "kind";
      const key = await readKey();
      if (!key) return "no-key";
      return state.blocked(key, ctx.clock.now().getTime()) ? "unavailable" : true;
    },

    async attempt(challenge, ctx): Promise<SolveAttempt> {
      const key = await readKey();
      if (!key) return { outcome: "failed", errorCode: "no_key", solverId: id };
      const tally: PuzzleTally = { cents: 0 };
      let errorCode: string | undefined;
      try {
        errorCode = await drive(challenge, ctx, key, tally);
      } catch (error) {
        errorCode = errorCodeOf(error, challenge, ctx, key, tally);
      }
      const costCents = Math.ceil(tally.cents);
      return errorCode === undefined ? { outcome: "solved", costCents, solverId: id } : { outcome: "failed", errorCode, costCents, solverId: id };
    },

    async testBalance(signal = new AbortController().signal) {
      const key = await readKey();
      if (!key) throw new ProviderError("no_key", `${id}: no API key is set`);
      state.clear();
      try {
        return await service.balance(key, signal);
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        state.noteError(error.code, key, Date.now());
        throw new ProviderError(error.code, redact(error.message, [key]));
      }
    },

    unavailableCode: () => state.unavailableCode(),
  };
}

/** The puzzle links: claude-vision, openai-vision, then each registry entry with a puzzle task, in registry order. */
export function createPuzzleSolvers(deps: PuzzleSolversDeps): ProviderLink[] {
  const http = deps.http ?? createPostJson();
  const services: PuzzleService[] = [
    visionService("claude-vision", deps.models?.["claude-vision"] ?? createClaudeVisionModel()),
    visionService("openai-vision", deps.models?.["openai-vision"] ?? createOpenAiVisionModel()),
  ];
  for (const entry of deps.entries) {
    if (entry.puzzle?.grid || entry.puzzle?.point) services.push(providerService(entry, http));
  }
  return services.map((service) => createPuzzleLink(service, requireState(deps.states, service.id), () => deps.readKey(service.id)));
}
