// The reCAPTCHA v2 grid driver of puzzle mode (captcha puzzle mode spec 2.4,
// D4): open the grid, then per round read it, ask the answer source, click the
// tiles with human input, ask again for replaced tiles, press Verify and read
// the verdict. Every wait runs on ctx.clock and every jitter on ctx.random.

import type { Box, FrameInfo } from "@antidetect/contracts";
import { CLICK_JITTER_PX, RECAPTCHA_INSET_PX } from "../solve/builtin.ts";
import { SOLVE_ERRORS } from "../solve/errors.ts";
import { checkboxPoint, humanClick, pollUntil, type Point } from "../solve/humanSteps.ts";
import { hostFrameId, listFrames, navigatedSince, readFlag, readLoadState, type PageMark } from "../solve/pageReads.ts";
import { RECAPTCHA_CHECKED_SCRIPT, RECAPTCHA_FILLED_SCRIPT } from "../solve/readScripts.ts";
import type { Challenge, SolverContext } from "../types.ts";
import { viewportOf } from "../vision/hcaptchaFrames.ts";
import { VISION_ERRORS } from "../vision/roundDriver.ts";
import { askGrid } from "./gridAsk.ts";
import { readGrid, type GridRead } from "./gridRead.ts";
import { gridFrame, placeGrid, type PlacedGrid } from "./recaptchaFrames.ts";
import type { GridAnswerSource, PuzzleTally } from "./types.ts";

export const RECAPTCHA_TIMING = {
  checkboxWaitMs: 8_000,
  settleMs: 1_000,
  pauseMinMs: 250,
  pauseSpanMs: 450,
  tileLoadMs: 8_000,
  verdictMs: 6_000,
  closedGraceMs: 8_000,
  pollMs: 500,
  maxRounds: 6,
  maxAsksPerRound: 6,
  maxReloads: 3,
} as const;

export const RECAPTCHA_ERRORS = {
  googleBlocked: "google_blocked",
  unsupportedPrompt: "unsupported_prompt",
  answerTimeout: VISION_ERRORS.answerTimeout,
  tooManyRounds: VISION_ERRORS.tooManyRounds,
  outOfViewport: VISION_ERRORS.outOfViewport,
  checkFailed: SOLVE_ERRORS.checkFailed,
  widgetNotFound: SOLVE_ERRORS.widgetNotFound,
} as const;

type Outcome = { step: "solved" } | { step: "next" } | { step: "failed"; code: string };

interface PageState {
  solved: boolean;
  frames: FrameInfo[];
  grid: FrameInfo | undefined;
}

interface TryState {
  deadlineMs: number;
  reloads: number;
}

const SOLVED: Outcome = { step: "solved" };
const NEXT: Outcome = { step: "next" };
const CLOSED = "closed";
const failed = (code: string): Outcome => ({ step: "failed", code });
const nowMs = (ctx: SolverContext): number => ctx.clock.now().getTime();

async function readState(challenge: Challenge, ctx: SolverContext): Promise<PageState> {
  const frames = await listFrames(ctx);
  const checked = challenge.frameId !== undefined && (await readFlag(ctx, "recaptcha anchor", RECAPTCHA_CHECKED_SCRIPT, challenge.frameId));
  const solved = checked || (await readFlag(ctx, "recaptcha response", RECAPTCHA_FILLED_SCRIPT, hostFrameId(frames, challenge.frameId)));
  return { solved, frames, grid: gridFrame(frames, challenge) };
}

// The box center moved by up to CLICK_JITTER_PX on each axis.
const jittered = (box: Box, ctx: SolverContext): Point => checkboxPoint(box, box.width / 2, CLICK_JITTER_PX, ctx.random);

const pause = (ctx: SolverContext): Promise<void> => ctx.clock.sleep(RECAPTCHA_TIMING.pauseMinMs + ctx.random() * RECAPTCHA_TIMING.pauseSpanMs, ctx.signal);

// Steps 1 and 2 of the try: a solved widget ends it, else a shown anchor with no grid gets one click.
async function openGrid(challenge: Challenge, ctx: SolverContext): Promise<Outcome> {
  const state = await readState(challenge, ctx);
  if (state.solved) return SOLVED;
  if (state.grid) return NEXT;
  const anchor = state.frames.find((info) => info.frameId === challenge.frameId);
  if (challenge.options.invisible === true || !anchor?.visible || anchor.box === undefined) return failed(RECAPTCHA_ERRORS.widgetNotFound);
  await humanClick(ctx, checkboxPoint(anchor.box, RECAPTCHA_INSET_PX, CLICK_JITTER_PX, ctx.random));
  const opened = await pollUntil(ctx, RECAPTCHA_TIMING.checkboxWaitMs, RECAPTCHA_TIMING.pollMs, async () => {
    const after = await readState(challenge, ctx);
    if (after.solved) return SOLVED;
    return after.grid ? NEXT : undefined;
  });
  return opened ?? failed(RECAPTCHA_ERRORS.checkFailed);
}

// The grid read and placed in page points, or the outcome that ends the round.
async function readPlaced(challenge: Challenge, ctx: SolverContext): Promise<PlacedGrid | Outcome> {
  const state = await readState(challenge, ctx);
  if (state.solved) return SOLVED;
  const viewport = viewportOf(state.frames);
  if (state.grid === undefined || viewport === undefined) return failed(RECAPTCHA_ERRORS.checkFailed);
  const read = await readGrid(ctx, state.grid.frameId);
  if (read === undefined) return failed(RECAPTCHA_ERRORS.checkFailed);
  if (read.blocked) return failed(RECAPTCHA_ERRORS.googleBlocked);
  const placed = placeGrid(state.grid, viewport, read);
  if (placed === "missing") return failed(RECAPTCHA_ERRORS.checkFailed);
  return placed === "outside" ? failed(RECAPTCHA_ERRORS.outOfViewport) : placed;
}

const isOutcome = (value: PlacedGrid | Outcome): value is Outcome => "step" in value;

async function clickTiles(tiles: readonly number[], grid: PlacedGrid, ctx: SolverContext): Promise<void> {
  for (const [index, tile] of tiles.entries()) {
    if (index > 0) await pause(ctx);
    await humanClick(ctx, jittered(grid.tiles[tile - 1]!, ctx));
  }
}

// Step 7: the grid once each clicked tile shows a loaded picture, or after 8 s as it is then.
async function afterTileLoad(grid: PlacedGrid, tiles: readonly number[], ctx: SolverContext): Promise<GridRead | undefined> {
  const loaded = await pollUntil(ctx, RECAPTCHA_TIMING.tileLoadMs, RECAPTCHA_TIMING.pollMs, async () => {
    const read = await readGrid(ctx, grid.frameId);
    return read !== undefined && tiles.every((tile) => read.tiles[tile - 1]?.loaded === true) ? read : undefined;
  });
  return loaded ?? readGrid(ctx, grid.frameId);
}

const pictureKey = (read: GridRead): string => `${read.rows}x${read.columns} ${read.tiles.map((tile) => tile.src).join(" ")}`;

// Steps 6 to 8: click the answer, then ask again for the replaced tiles until an empty answer or 6 asks.
async function selectTiles(first: number[], start: PlacedGrid, ask: (grid: PlacedGrid, candidates: number[]) => Promise<number[] | Outcome>, ctx: SolverContext): Promise<PlacedGrid | Outcome> {
  let grid = start;
  let tiles = first;
  for (let asks = 1; tiles.length > 0; asks += 1) {
    await clickTiles(tiles, grid, ctx);
    const read = await afterTileLoad(grid, tiles, ctx);
    if (read === undefined) return failed(RECAPTCHA_ERRORS.checkFailed);
    const replaced = tiles.filter((tile) => read.tiles[tile - 1]?.src !== grid.read.tiles[tile - 1]?.src);
    grid = { ...grid, read };
    if (replaced.length === 0 || asks >= RECAPTCHA_TIMING.maxAsksPerRound) break;
    const answer = await ask(grid, replaced);
    if (!Array.isArray(answer)) return answer;
    tiles = answer;
  }
  return grid;
}

// A page that navigates after Verify took the token before a poll saw it.
async function verdict(challenge: Challenge, ctx: SolverContext, mark: PageMark, before: string): Promise<Outcome> {
  const seen = await pollUntil(ctx, RECAPTCHA_TIMING.verdictMs, RECAPTCHA_TIMING.pollMs, async () => {
    if (navigatedSince(mark, await readLoadState(ctx))) return SOLVED;
    const state = await readState(challenge, ctx);
    if (state.solved) return SOLVED;
    if (state.grid === undefined) return CLOSED;
    const read = await readGrid(ctx, state.grid.frameId);
    if (read === undefined) return undefined;
    return read.errors.length > 0 || read.blocked || pictureKey(read) !== before ? NEXT : undefined;
  });
  if (seen === CLOSED) return afterClose(challenge, ctx, mark);
  return seen ?? NEXT;
}

// A closed grid with an empty field fails only when no navigation, token or new grid follows within the grace.
async function afterClose(challenge: Challenge, ctx: SolverContext, mark: PageMark): Promise<Outcome> {
  const seen = await pollUntil(ctx, RECAPTCHA_TIMING.closedGraceMs, RECAPTCHA_TIMING.pollMs, async () => {
    if (navigatedSince(mark, await readLoadState(ctx))) return SOLVED;
    const state = await readState(challenge, ctx);
    if (state.solved) return SOLVED;
    return state.grid ? NEXT : undefined;
  });
  if (seen === undefined) ctx.log.warn(`recaptcha on ${challenge.host}: the grid closed with an empty field and the page stayed for ${RECAPTCHA_TIMING.closedGraceMs} ms`);
  return seen ?? failed(RECAPTCHA_ERRORS.checkFailed);
}

// Step 5: a reload, or the unsupported_prompt failure after the third one.
async function reload(grid: PlacedGrid, tryState: TryState, tag: string, ctx: SolverContext): Promise<Outcome | undefined> {
  if (grid.reload === undefined) {
    ctx.log.warn(`${tag}: the source cannot read the prompt and the grid shows no reload button`);
    return failed(RECAPTCHA_ERRORS.unsupportedPrompt);
  }
  tryState.reloads += 1;
  await humanClick(ctx, jittered(grid.reload, ctx));
  return tryState.reloads >= RECAPTCHA_TIMING.maxReloads ? failed(RECAPTCHA_ERRORS.unsupportedPrompt) : undefined;
}

type AskResult = number[] | "unsupported" | Outcome;

async function runRound(round: number, challenge: Challenge, ctx: SolverContext, source: GridAnswerSource, tally: PuzzleTally, tryState: TryState): Promise<Outcome> {
  const tag = `recaptcha grid on ${challenge.host} round ${round}`;
  let asks = 0;
  const ask = async (grid: PlacedGrid, candidates: number[]): Promise<AskResult> => {
    asks += 1;
    const request = { grid, candidates, followUp: asks > 1, tag: `${tag} ask ${asks}`, deadlineMs: tryState.deadlineMs };
    const reply = await askGrid(request, challenge, ctx, source, tally);
    if (reply === "timeout") return failed(RECAPTCHA_ERRORS.answerTimeout);
    if (reply.status === "unsupported") return "unsupported";
    return [...new Set(reply.tiles)].filter((tile) => candidates.includes(tile));
  };
  // A follow-up ask that cannot read the prompt leaves the grid for Verify.
  const followUp = async (grid: PlacedGrid, candidates: number[]): Promise<number[] | Outcome> => {
    const answer = await ask(grid, candidates);
    return answer === "unsupported" ? [] : answer;
  };
  for (;;) {
    await ctx.clock.sleep(RECAPTCHA_TIMING.settleMs, ctx.signal);
    if (nowMs(ctx) >= tryState.deadlineMs) return failed(RECAPTCHA_ERRORS.answerTimeout);
    const placed = await readPlaced(challenge, ctx);
    if (isOutcome(placed)) return placed;
    asks = 0;
    const first = await ask(placed, placed.tiles.map((_, index) => index + 1));
    if (first === "unsupported") {
      const stop = await reload(placed, tryState, tag, ctx);
      if (stop !== undefined) return stop;
      continue;
    }
    if (!Array.isArray(first)) return first;
    const selected = await selectTiles(first, placed, followUp, ctx);
    if (isOutcome(selected)) return selected;
    const mark = await readLoadState(ctx);
    await pause(ctx);
    await humanClick(ctx, jittered(selected.verify, ctx));
    return verdict(challenge, ctx, mark, pictureKey(selected.read));
  }
}

/** One try: the error code of a failed try, or undefined when it solved. */
export async function driveRecaptchaGrid(challenge: Challenge, ctx: SolverContext, source: GridAnswerSource, tally: PuzzleTally): Promise<string | undefined> {
  const tryState: TryState = { deadlineMs: nowMs(ctx) + ctx.settings.answerTimeoutSeconds * 1000, reloads: 0 };
  let outcome = await openGrid(challenge, ctx);
  for (let round = 1; outcome.step === "next"; round += 1) {
    if (round > RECAPTCHA_TIMING.maxRounds) return RECAPTCHA_ERRORS.tooManyRounds;
    outcome = await runRound(round, challenge, ctx, source, tally, tryState);
  }
  return outcome.step === "failed" ? outcome.code : undefined;
}
