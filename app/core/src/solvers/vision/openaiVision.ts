// OpenAI vision through the openai SDK Responses API (vision captcha solver
// spec 2.6, D6). The model id and its price come from the OpenAI docs read on
// 2026-12-06. One client per call, so the key of the call is the only key it holds.

import OpenAI from "openai";
import { ProviderError } from "../providers/providerErrors.ts";
import type { GridAsk } from "../puzzle/types.ts";
import { GRID_SCHEMA, gridInstruction, parseGridAnswer } from "./gridAnswer.ts";
import { ANSWER_SCHEMA, instruction, errorText, MODEL_CALL_TIMEOUT_MS, parseAnswer, replyOf, type RawReply, type VisionModel, type VisionRequest } from "./visionModel.ts";

export const OPENAI_VISION_MODEL = "gpt-6.2-astra";
// Pinned, so an OPENAI_BASE_URL of the core's environment never receives the operator's key.
const OPENAI_API = "https://api.openai.com/v1";

export interface OpenAiVisionOptions {
  /** A test passes a fake fetch; absent, the SDK's global fetch runs. */
  fetch?: typeof fetch;
}

// An empty account answers HTTP 429 with the code insufficient_quota, or a 400 that names billing.
const BILLING_MESSAGE = /billing|quota|credit/i;

export function openAiError(error: unknown): unknown {
  if (error instanceof OpenAI.APIUserAbortError) return error;
  if (error instanceof OpenAI.APIConnectionTimeoutError) return new ProviderError("answer_timeout", `openai-vision: no answer in ${MODEL_CALL_TIMEOUT_MS} ms: ${errorText(error)}`);
  if (!(error instanceof OpenAI.APIError)) return error;
  const detail = `openai-vision: HTTP ${String(error.status)}: ${error.message}`;
  if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError) return new ProviderError("ERROR_KEY_DENIED_ACCESS", detail);
  if (error.code === "insufficient_quota" || (error instanceof OpenAI.BadRequestError && BILLING_MESSAGE.test(error.message))) {
    return new ProviderError("ERROR_ZERO_BALANCE", detail);
  }
  if (error instanceof OpenAI.RateLimitError) return new ProviderError("ERROR_RATE_LIMIT", detail);
  return new ProviderError("model_error", detail);
}

function imagePart(data: string): OpenAI.Responses.ResponseInputImage {
  return { type: "input_image", detail: "original", image_url: `data:image/png;base64,${data}` };
}

function rawReplyOf(response: OpenAI.Responses.Response): RawReply {
  const usage = { inputTokens: response.usage?.input_tokens ?? 0, outputTokens: response.usage?.output_tokens ?? 0 };
  let text = "";
  for (const item of response.output) {
    if (item.type !== "message") continue;
    for (const part of item.content) {
      if (part.type === "refusal") return { status: "refused", usage };
      if (part.type === "output_text") text += part.text;
    }
  }
  return response.status === "completed" ? { status: "text", text, usage } : { status: "malformed", usage };
}

export function createOpenAiVisionModel(options: OpenAiVisionOptions = {}): VisionModel {
  function client(key: string): OpenAI {
    return new OpenAI({
      apiKey: key,
      timeout: MODEL_CALL_TIMEOUT_MS,
      maxRetries: 0,
      ...(options.fetch ? { fetch: options.fetch } : {}),
      baseURL: OPENAI_API,
    });
  }

  async function complete(images: readonly string[], text: string, format: { name: string; schema: Record<string, unknown> }, key: string, signal: AbortSignal): Promise<RawReply> {
    let response: OpenAI.Responses.Response;
    try {
      response = await client(key).responses.create(
        {
          model: OPENAI_VISION_MODEL,
          reasoning: { effort: "low" },
          input: [{ role: "user", content: [...images.map(imagePart), { type: "input_text", text }] }],
          text: { format: { type: "json_schema", ...format, strict: true } },
        },
        { signal },
      );
    } catch (error) {
      throw openAiError(error);
    }
    return rawReplyOf(response);
  }

  return {
    price: { inputCentsPerMillion: 800, outputCentsPerMillion: 4000 },

    async ask(request: VisionRequest, key: string, signal: AbortSignal) {
      const raw = await complete([request.shotA, request.shotB], instruction(request), { name: "hcaptcha_answer", schema: ANSWER_SCHEMA }, key, signal);
      return replyOf(raw, parseAnswer);
    },

    async askGrid(ask: GridAsk, key: string, signal: AbortSignal) {
      const raw = await complete([ask.picture], gridInstruction(ask), { name: "recaptcha_grid", schema: GRID_SCHEMA }, key, signal);
      return replyOf(raw, parseGridAnswer);
    },

    async listModels(key: string, signal: AbortSignal): Promise<void> {
      try {
        await client(key).models.list({ signal });
      } catch (error) {
        throw openAiError(error);
      }
    },
  };
}
