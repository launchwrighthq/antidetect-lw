// The reCAPTCHA grid ask of a vision model (captcha puzzle mode spec 2.5, D6):
// the tile schema both vendors fill, the instruction and the shape check.

import type { GridAsk } from "../puzzle/types.ts";

export interface GridAnswer {
  prompt: string;
  tiles: number[];
  unsupported: boolean;
}

export const GRID_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["prompt", "tiles", "unsupported"],
  properties: {
    prompt: { type: "string" },
    tiles: { type: "array", items: { type: "integer" } },
    unsupported: { type: "boolean" },
  },
} as const;

export function gridInstruction(ask: Pick<GridAsk, "rows" | "columns" | "prompt" | "candidates">): string {
  const count = ask.rows * ask.columns;
  return [
    `The image is one reCAPTCHA picture grid of ${ask.rows} rows and ${ask.columns} columns.`,
    `The tiles count from 1 to ${count}, left to right, then top to bottom: tile 1 is top left, tile ${ask.columns} is top right, tile ${count} is bottom right.`,
    `The prompt of the grid reads: ${JSON.stringify(ask.prompt)}.`,
    `Put in tiles every tile that matches the prompt, chosen only from these candidates: ${ask.candidates.join(", ")}. An empty list means no candidate matches.`,
    "When one picture spans the grid, a tile matches when it shows any part of the object.",
    "Copy the prompt into prompt. Set unsupported to true when you cannot read the prompt or solve it.",
  ].join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The answer of a JSON reply, or undefined when the text does not fit the schema.
export function parseGridAnswer(text: string): GridAnswer | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  if (!isRecord(value) || typeof value.prompt !== "string" || !Array.isArray(value.tiles) || typeof value.unsupported !== "boolean") return undefined;
  if (!value.tiles.every((tile) => Number.isInteger(tile))) return undefined;
  return { prompt: value.prompt, tiles: value.tiles as number[], unsupported: value.unsupported };
}
