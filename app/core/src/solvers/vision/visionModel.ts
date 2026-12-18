// The seam between the round driver and a vision model vendor (vision captcha
// solver spec 2.5, 2.6): the request, the answer schema both vendors fill, the
// shape check of an answer and the token price of a call.

import type { GridAsk } from "../puzzle/types.ts";
import type { GridAnswer } from "./gridAnswer.ts";

export type VisionSolverId = "claude-vision" | "openai-vision";

export interface VisionRequest {
  /** PNG screenshots of the challenge frame, base64, taken 700 ms apart (A then B). */
  shotA: string;
  shotB: string;
  width: number;
  height: number;
}

export interface VisionAction {
  type: "click" | "drag";
  x: number;
  y: number;
  toX: number | null;
  toY: number | null;
}

export interface VisionAnswer {
  prompt: string;
  actions: VisionAction[];
  submit: { x: number; y: number };
  skip: boolean;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

/** answer: the schema-shaped reply; refused: the vendor's refusal; malformed: text that is not the schema. */
export type ModelReply<T> = { status: "answer"; answer: T; usage: TokenUsage } | { status: "refused" | "malformed"; usage: TokenUsage };

export type VisionReply = ModelReply<VisionAnswer>;

/** The reply text of one vendor call before the schema check; malformed: the vendor did not complete it. */
export type RawReply = { status: "text"; text: string; usage: TokenUsage } | { status: "refused" | "malformed"; usage: TokenUsage };

export function replyOf<T>(raw: RawReply, parse: (text: string) => T | undefined): ModelReply<T> {
  if (raw.status !== "text") return { status: raw.status, usage: raw.usage };
  const answer = parse(raw.text);
  return answer === undefined ? { status: "malformed", usage: raw.usage } : { status: "answer", answer, usage: raw.usage };
}

/** List prices in US cents per million tokens. */
export interface TokenPrice {
  inputCentsPerMillion: number;
  outputCentsPerMillion: number;
}

export interface VisionModel {
  readonly price: TokenPrice;
  /** One answer for one round; a vendor error throws ProviderError with a code of spec 2.2. */
  ask(request: VisionRequest, key: string, signal: AbortSignal): Promise<VisionReply>;
  /** One answer for one reCAPTCHA grid picture (puzzle mode spec 2.5); errors as ask. */
  askGrid(ask: GridAsk, key: string, signal: AbortSignal): Promise<ModelReply<GridAnswer>>;
  /** The Test call: lists the vendor's models with the key and throws ProviderError when it fails. */
  listModels(key: string, signal: AbortSignal): Promise<void>;
}

export const MODEL_CALL_TIMEOUT_MS = 30_000;

// The SDK error text with its cause. Both SDKs call any connection error whose
// text names a timeout a timeout error, so the cause tells a slow answer from a reset.
export function errorText(error: Error): string {
  const { cause } = error as { cause?: unknown };
  return cause instanceof Error ? `${error.message} (${cause.message})` : error.message;
}

export const ANSWER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["prompt", "actions", "submit", "skip"],
  properties: {
    prompt: { type: "string" },
    actions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "x", "y", "toX", "toY"],
        properties: {
          type: { enum: ["click", "drag"] },
          x: { type: "number" },
          y: { type: "number" },
          toX: { type: ["number", "null"] },
          toY: { type: ["number", "null"] },
        },
      },
    },
    submit: {
      type: "object",
      additionalProperties: false,
      required: ["x", "y"],
      properties: { x: { type: "number" }, y: { type: "number" } },
    },
    skip: { type: "boolean" },
  },
} as const;

export function instruction(request: Pick<VisionRequest, "width" | "height">): string {
  return [
    "The two images are two moments, 700 ms apart, of one hCaptcha challenge frame.",
    "Objects fade in and out at fixed spots, so an object may show in only one image.",
    "Read the prompt text at the top of the frame and solve it.",
    `Answer in the pixels of these images (${request.width} x ${request.height}, origin at the top left).`,
    "Give each click or drag in order, and the point of the submit button (Next, Verify or Skip).",
    'A drag has its target in toX and toY; a click has null there. Set skip to true when you cannot solve the round.',
  ].join("\n");
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readAction(value: unknown): VisionAction | undefined {
  if (!isRecord(value) || (value.type !== "click" && value.type !== "drag") || !isNumber(value.x) || !isNumber(value.y)) return undefined;
  const toX = isNumber(value.toX) ? value.toX : null;
  const toY = isNumber(value.toY) ? value.toY : null;
  return { type: value.type, x: value.x, y: value.y, toX, toY };
}

// The answer of a JSON reply, or undefined when the text does not fit the schema.
export function parseAnswer(text: string): VisionAnswer | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  if (!isRecord(value) || typeof value.prompt !== "string" || !Array.isArray(value.actions) || typeof value.skip !== "boolean") return undefined;
  const submit = value.submit;
  if (!isRecord(submit) || !isNumber(submit.x) || !isNumber(submit.y)) return undefined;
  const actions = value.actions.map(readAction);
  if (actions.some((action) => action === undefined)) return undefined;
  return { prompt: value.prompt, actions: actions as VisionAction[], submit: { x: submit.x, y: submit.y }, skip: value.skip };
}

// The fractional cents of one call; the try rounds the sum up (D8).
export function callCents(usage: TokenUsage, price: TokenPrice): number {
  return (usage.inputTokens * price.inputCentsPerMillion + usage.outputTokens * price.outputCentsPerMillion) / 1_000_000;
}
