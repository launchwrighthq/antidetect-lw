// The seam between a puzzle widget driver and an answer source (captcha puzzle
// mode spec 2.3, D3). A driver reads the page and clicks; a source only answers.
// A source throws ProviderError for a service or model error, and the puzzle
// link turns it into the try's error code. This file holds types only.

import type { Point } from "../solve/humanSteps.ts";
import type { SolverContext } from "../types.ts";

/** One ask of the reCAPTCHA grid driver (2.4, 2.5). Tiles count from 1, left to right, top to bottom. */
export interface GridAsk {
  /** PNG base64 of the tile table, an engine screenshot (D5). */
  picture: string;
  /** Picture size in image pixels. */
  width: number;
  height: number;
  rows: number;
  columns: number;
  /** The prompt text as the grid shows it, such as "Select all images with traffic lights". */
  prompt: string;
  /** The tiles the answer may name: every tile on a first ask, the replaced tiles on a follow-up. */
  candidates: number[];
  /** On a follow-up ask, a PNG base64 engine screenshot of each candidate tile, keyed by tile number. */
  tilePictures?: Record<number, string>;
  pageUrl: string;
  siteKey?: string;
}

/** tiles: the matching candidates; unsupported: the source cannot read this prompt. costCents is fractional. */
export type GridReply = { status: "tiles"; tiles: number[]; costCents: number } | { status: "unsupported"; costCents: number };

export interface GridAnswerSource {
  answerGrid(ask: GridAsk, ctx: SolverContext): Promise<GridReply>;
}

/** One ask of the hCaptcha coordinate round (2.6). */
export interface PointAsk {
  /** PNG base64 of the challenge frame, an engine screenshot. */
  picture: string;
  width: number;
  height: number;
  instruction: string;
  pageUrl: string;
}

/** points in picture pixels, origin top left. costCents is fractional. */
export interface PointReply {
  points: Point[];
  costCents: number;
}

export interface PointAnswerSource {
  answerPoints(ask: PointAsk, ctx: SolverContext): Promise<PointReply>;
}

/** The fractional cents of the asks of one try; the link rounds the sum up. */
export interface PuzzleTally {
  cents: number;
}
