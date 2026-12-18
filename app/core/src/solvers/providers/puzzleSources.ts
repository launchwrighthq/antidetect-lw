// The answer sources of the paid services in puzzle mode (captcha puzzle mode spec
// 2.5, 2.6, D6, D7). Each source sends the registry's puzzle task through the
// createTask protocol and turns the solution into tiles or picture points.
// A service or answer error goes up as ProviderError; each reply carries its cost.

import type { GridAnswerSource, GridAsk, PointAnswerSource, PointAsk } from "../puzzle/types.ts";
import type { Point } from "../solve/humanSteps.ts";
import type { SolverContext } from "../types.ts";
import { capsolverQuestion } from "./capsolverLabels.ts";
import { runRawTask } from "./createTaskAdapter.ts";
import type { PostJson } from "./postJson.ts";
import { ProviderError } from "./providerErrors.ts";
import type { CreateTaskProvider, PuzzleTask } from "./registry.ts";

type Send = (task: Record<string, unknown>, ctx: SolverContext) => Promise<Record<string, unknown>>;

function sender(entry: CreateTaskProvider, key: string, http: PostJson): Send {
  return async (task, ctx) => {
    const run = { http, clock: ctx.clock, signal: ctx.signal, answerTimeoutMs: ctx.settings.answerTimeoutSeconds * 1000 };
    return (await runRawTask(entry, key, task, run)).solution;
  };
}

function perTask(task: PuzzleTask): number {
  return task.pricePer1000Cents / 1000;
}

function badAnswer(entry: CreateTaskProvider, message: string): ProviderError {
  return new ProviderError("answer_incomplete", `${entry.id}: ${message}`);
}

/** Tile numbers from 1 of a list of indexes counted from base; every index must name a tile of the grid. */
function tileNumbers(entry: CreateTaskProvider, value: unknown, base: 0 | 1, ask: GridAsk): number[] {
  const total = ask.rows * ask.columns;
  if (!Array.isArray(value)) throw badAnswer(entry, "the grid answer has no tile list");
  return value.map((index: unknown) => {
    const tile = typeof index === "number" && Number.isInteger(index) ? index - base + 1 : NaN;
    if (!(tile >= 1 && tile <= total)) throw badAnswer(entry, `the grid answer names tile index ${String(index)} of ${total}`);
    return tile;
  });
}

function keepCandidates(tiles: number[], candidates: number[]): number[] {
  return [...new Set(tiles)].filter((tile) => candidates.includes(tile)).sort((a, b) => a - b);
}

/** 2Captcha answers [{ x, y }], Anti-Captcha answers [[x, y]]. */
function readPoints(entry: CreateTaskProvider, value: unknown): Point[] {
  if (!Array.isArray(value)) throw badAnswer(entry, "the answer has no coordinates list");
  return value.map((item: unknown) => {
    const pair = Array.isArray(item) ? item : [(item as Partial<Point> | null)?.x, (item as Partial<Point> | null)?.y];
    const [x, y] = pair as unknown[];
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) {
      throw badAnswer(entry, `the answer holds a coordinate that is not a point: ${JSON.stringify(item)}`);
    }
    return { x, y };
  });
}

/** The tile from 1 that holds a picture point, or undefined for a point outside the picture. */
export function tileAtPoint(point: Point, ask: Pick<GridAsk, "width" | "height" | "rows" | "columns">): number | undefined {
  if (point.x < 0 || point.y < 0 || point.x >= ask.width || point.y >= ask.height) return undefined;
  const column = Math.floor(point.x / (ask.width / ask.columns));
  const row = Math.floor(point.y / (ask.height / ask.rows));
  return row * ask.columns + column + 1;
}

// CapSolver docs (ReCaptchaClassification page, read 2026-12-14) do not state the index base
// of objects. Their example answer [0, 1, 2, 3] holds 0, so the source counts from 0.
const CAPSOLVER_OBJECTS_BASE = 0;

function capsolverGrid(entry: CreateTaskProvider, task: PuzzleTask, send: Send): GridAnswerSource {
  return {
    async answerGrid(ask, ctx) {
      const question = capsolverQuestion(ask.prompt);
      if (!question) return { status: "unsupported", costCents: 0 };
      const fields = { type: task.type, question, websiteURL: ask.pageUrl, ...(ask.siteKey ? { websiteKey: ask.siteKey } : {}) };
      if (ask.tilePictures) return capsolverTiles(entry, task, send, ask, fields, ctx);
      const solution = await send({ ...fields, image: ask.picture }, ctx);
      // A picture CapSolver cannot read answers { type: "", size: 0, hasObject: false } (live run, 2026-12-14).
      if (solution.type === "" && solution.size === 0) return { status: "unsupported", costCents: perTask(task) };
      if (solution.type !== "multi") throw badAnswer(entry, `the round answer is not a multi answer: ${JSON.stringify(solution).slice(0, 200)}`);
      if (typeof solution.size === "number" && solution.size !== ask.columns) {
        throw badAnswer(entry, `the answer reads a grid of size ${solution.size}, the page shows ${ask.columns} columns`);
      }
      const tiles = tileNumbers(entry, solution.objects, CAPSOLVER_OBJECTS_BASE, ask);
      return { status: "tiles", tiles: keepCandidates(tiles, ask.candidates), costCents: perTask(task) };
    },
  };
}

// A follow-up ask sends each replaced tile alone and reads a single answer per tile.
async function capsolverTiles(
  entry: CreateTaskProvider,
  task: PuzzleTask,
  send: Send,
  ask: GridAsk,
  fields: Record<string, unknown>,
  ctx: SolverContext,
): Promise<{ status: "tiles"; tiles: number[]; costCents: number }> {
  const tiles: number[] = [];
  for (const tile of ask.candidates) {
    const image = ask.tilePictures?.[tile];
    if (!image) throw new ProviderError("challenge_incomplete", `${entry.id}: the follow-up ask has no picture of tile ${tile}`);
    const solution = await send({ ...fields, image }, ctx);
    if (solution.type !== "single" || typeof solution.hasObject !== "boolean") {
      throw badAnswer(entry, `the answer of tile ${tile} is not a single answer with hasObject`);
    }
    if (solution.hasObject) tiles.push(tile);
  }
  return { status: "tiles", tiles, costCents: perTask(task) * ask.candidates.length };
}

function twoCaptchaGrid(entry: CreateTaskProvider, task: PuzzleTask, send: Send): GridAnswerSource {
  return {
    async answerGrid(ask, ctx) {
      // No imgType: 2Captcha's recaptcha type needs the original picture, which D5 rules out.
      const body = { type: task.type, body: ask.picture, rows: ask.rows, columns: ask.columns, comment: ask.prompt, canNoAnswer: 1 };
      const solution = await send(body, ctx);
      const tiles = tileNumbers(entry, solution.click, 1, ask);
      return { status: "tiles", tiles: keepCandidates(tiles, ask.candidates), costCents: perTask(task) };
    },
  };
}

function coordinatesGrid(entry: CreateTaskProvider, task: PuzzleTask, send: Send): GridAnswerSource {
  return {
    async answerGrid(ask, ctx) {
      const solution = await send({ type: task.type, body: ask.picture, comment: ask.prompt, mode: "points", websiteURL: ask.pageUrl }, ctx);
      const tiles = readPoints(entry, solution.coordinates).flatMap((point) => tileAtPoint(point, ask) ?? []);
      return { status: "tiles", tiles: keepCandidates(tiles, ask.candidates), costCents: perTask(task) };
    },
  };
}

/** The grid source of a registry entry, or undefined when the entry has no grid task (Capzy). */
export function createProviderGridSource(entry: CreateTaskProvider, key: string, http: PostJson): GridAnswerSource | undefined {
  const task = entry.puzzle?.grid;
  if (!task) return undefined;
  const send = sender(entry, key, http);
  switch (task.type) {
    case "ReCaptchaV2Classification":
      return capsolverGrid(entry, task, send);
    case "GridTask":
      return twoCaptchaGrid(entry, task, send);
    case "ImageToCoordinatesTask":
      return coordinatesGrid(entry, task, send);
    default:
      throw new Error(`${entry.id}: no grid source reads the task type ${task.type}`);
  }
}

// The fields of a point task beside type, body and comment.
const POINT_TASK_FIELDS: Readonly<Record<string, (ask: PointAsk) => Record<string, unknown>>> = {
  CoordinatesTask: () => ({}),
  ImageToCoordinatesTask: (ask) => ({ mode: "points", websiteURL: ask.pageUrl }),
};

/** The point source of a registry entry, or undefined when the entry has no point task. */
export function createProviderPointSource(entry: CreateTaskProvider, key: string, http: PostJson): PointAnswerSource | undefined {
  const task = entry.puzzle?.point;
  if (!task) return undefined;
  const extraFields = POINT_TASK_FIELDS[task.type];
  if (!extraFields) throw new Error(`${entry.id}: no point source reads the task type ${task.type}`);
  const send = sender(entry, key, http);
  return {
    async answerPoints(ask, ctx) {
      const solution = await send({ type: task.type, body: ask.picture, comment: ask.instruction, ...extraFields(ask) }, ctx);
      return { points: readPoints(entry, solution.coordinates), costCents: perTask(task) };
    },
  };
}
