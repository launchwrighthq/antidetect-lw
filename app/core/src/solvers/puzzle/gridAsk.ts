// One ask of the reCAPTCHA grid driver (captcha puzzle mode spec 2.4, D5):
// engine screenshots clipped to the tile table, and to each candidate tile on
// a follow-up, scaled to the natural picture size, then the answer source call
// within the answer timeout.

import type { Box } from "@antidetect/contracts";
import type { Challenge, SolverContext } from "../types.ts";
import { askWithin } from "./answerDeadline.ts";
import type { PlacedGrid } from "./recaptchaFrames.ts";
import { scalePng, type ScaledPng } from "./scalePng.ts";
import type { GridAnswerSource, GridAsk, GridReply, PuzzleTally } from "./types.ts";

const PROMPT_LOG_CHARS = 160;

type Size = { width: number; height: number };

// A clipped engine screenshot, scaled to the natural size of the picture it shows when that size is known.
async function shoot(clip: Box, natural: Size | undefined, ctx: SolverContext): Promise<ScaledPng> {
  const shot = await ctx.automation.screenshot({ clip, tab: ctx.tabId });
  return natural !== undefined && natural.width > 0 && natural.height > 0 ? scalePng(shot.dataBase64, natural.width, natural.height) : shot;
}

// The grid picture is the largest natural picture of the tiles: a replaced tile holds a smaller one.
function gridPictureSize(grid: PlacedGrid): Size | undefined {
  const sizes = grid.read.tiles.map((tile) => tile.natural).filter((size) => size.width > 0 && size.height > 0);
  return sizes.reduce<Size | undefined>((largest, size) => (largest === undefined || size.width > largest.width ? size : largest), undefined);
}

async function tilePictures(grid: PlacedGrid, candidates: readonly number[], ctx: SolverContext): Promise<Record<number, string>> {
  const pictures: Record<number, string> = {};
  for (const tile of candidates) {
    const box = grid.tiles[tile - 1];
    if (box === undefined) throw new Error(`the recaptcha grid has no tile ${tile}`);
    pictures[tile] = (await shoot(box, grid.read.tiles[tile - 1]?.natural, ctx)).dataBase64;
  }
  return pictures;
}

async function buildAsk(grid: PlacedGrid, candidates: number[], followUp: boolean, challenge: Challenge, ctx: SolverContext): Promise<GridAsk> {
  const shot = await shoot(grid.table, gridPictureSize(grid), ctx);
  const ask: GridAsk = {
    picture: shot.dataBase64,
    width: shot.width,
    height: shot.height,
    rows: grid.read.rows,
    columns: grid.read.columns,
    prompt: grid.read.prompt,
    candidates,
    pageUrl: challenge.pageUrl,
  };
  if (followUp) ask.tilePictures = await tilePictures(grid, candidates, ctx);
  if (challenge.siteKey !== undefined) ask.siteKey = challenge.siteKey;
  return ask;
}

function replyText(reply: GridReply): string {
  return reply.status === "unsupported" ? "unsupported" : `tiles [${reply.tiles.join(", ")}]`;
}

/** The reply with its cost added to the tally, or "timeout" past the try's deadline. */
export async function askGrid(
  request: { grid: PlacedGrid; candidates: number[]; followUp: boolean; tag: string; deadlineMs: number },
  challenge: Challenge,
  ctx: SolverContext,
  source: GridAnswerSource,
  tally: PuzzleTally,
): Promise<GridReply | "timeout"> {
  const ask = await buildAsk(request.grid, request.candidates, request.followUp, challenge, ctx);
  const askedMs = ctx.clock.now().getTime();
  const reply = await askWithin(ctx, request.deadlineMs, Number.POSITIVE_INFINITY, request.tag, (signal) => source.answerGrid(ask, { ...ctx, signal }));
  if (reply === "timeout") return reply;
  tally.cents += reply.costCents;
  const prompt = JSON.stringify(ask.prompt.slice(0, PROMPT_LOG_CHARS));
  ctx.log.info(`${request.tag}: prompt ${prompt}, ${ask.candidates.length} candidates, ${replyText(reply)}, source ${ctx.clock.now().getTime() - askedMs} ms`);
  return reply;
}
