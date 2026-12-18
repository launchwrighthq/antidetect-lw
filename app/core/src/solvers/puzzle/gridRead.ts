// The typed read of the reCAPTCHA image grid (captcha puzzle mode spec 2.4).
// Boxes are CSS pixels of the grid frame. Tiles count from 1 in document
// order: left to right, top to bottom.

import type { Box, EvaluateResult } from "@antidetect/contracts";
import { EngineCallError } from "@antidetect/engine-host";
import type { TabContext } from "../solve/pageReads.ts";
import { GRID_READ_SCRIPT } from "./gridReadScript.ts";

export interface GridTile {
  box: Box;
  /** The picture address; a replaced tile gets a new one. */
  src: string;
  selected: boolean;
  /** The picture finished loading and the tile shows no replacement fade. */
  loaded: boolean;
  /** The natural size of the tile's picture: the whole grid picture, or the one replaced tile. 0 x 0 before it loads. */
  natural: { width: number; height: number };
}

export interface GridRead {
  /** Google's block page, "Try again later". */
  blocked: boolean;
  rows: number;
  columns: number;
  /** The tile table, or null when none shows. */
  table: Box | null;
  tiles: GridTile[];
  prompt: string;
  /** The button that reads Verify, Skip or Next. */
  verify: { box: Box; label: string } | null;
  reload: Box | null;
  /** The class names of the visible error lines. */
  errors: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function isBox(value: unknown): value is Box {
  return isRecord(value) && ["x", "y", "width", "height"].every((name) => typeof value[name] === "number");
}

function isTile(value: unknown): value is GridTile {
  if (!isRecord(value) || !isRecord(value.natural) || typeof value.natural.width !== "number" || typeof value.natural.height !== "number") return false;
  return isBox(value.box) && typeof value.src === "string" && typeof value.selected === "boolean" && typeof value.loaded === "boolean";
}

function isVerify(value: unknown): value is GridRead["verify"] {
  return value === null || (isRecord(value) && isBox(value.box) && typeof value.label === "string");
}

// The read when its shape holds and a shown table has rows x columns tiles.
export function parseGridRead(json: unknown): GridRead | undefined {
  if (!isRecord(json)) return undefined;
  const { blocked, rows, columns, table, tiles, prompt, verify, reload, errors } = json;
  if (typeof blocked !== "boolean" || typeof rows !== "number" || typeof columns !== "number" || typeof prompt !== "string") return undefined;
  if (!(table === null || isBox(table)) || !(reload === null || isBox(reload)) || !isVerify(verify)) return undefined;
  if (!Array.isArray(tiles) || !tiles.every(isTile) || !Array.isArray(errors) || !errors.every((line) => typeof line === "string")) return undefined;
  if (table !== null && tiles.length !== rows * columns) return undefined;
  return { blocked, rows, columns, table, tiles, prompt, verify, reload, errors };
}

function answerOf(result: EvaluateResult): string {
  return result.ok ? JSON.stringify(result.json).slice(0, 200) : `error ${result.error ?? "unknown"}`;
}

// The grid now, or undefined when the frame is gone or the read gives no grid shape.
export async function readGrid(ctx: TabContext, frameId: string): Promise<GridRead | undefined> {
  let result: EvaluateResult;
  try {
    result = await ctx.automation.evaluate(GRID_READ_SCRIPT, "isolated", { tab: ctx.tabId, frameId });
  } catch (error) {
    if (error instanceof EngineCallError && error.code === "no_such_frame") return undefined;
    throw error;
  }
  const grid = result.ok ? parseGridRead(result.json) : undefined;
  if (grid === undefined) ctx.log.warn(`the recaptcha grid read on tab ${ctx.tabId} gave ${answerOf(result)}`);
  return grid;
}
