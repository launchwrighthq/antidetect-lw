// Claude vision through @anthropic-ai/sdk (vision captcha solver spec 2.6, D5).
// One client per call, so the key of the call is the only key the client holds.

import Anthropic from "@anthropic-ai/sdk";
import { ProviderError } from "../providers/providerErrors.ts";
import type { GridAsk } from "../puzzle/types.ts";
import { GRID_SCHEMA, gridInstruction, parseGridAnswer } from "./gridAnswer.ts";
import { ANSWER_SCHEMA, instruction, errorText, MODEL_CALL_TIMEOUT_MS, parseAnswer, replyOf, type RawReply, type VisionModel, type VisionRequest } from "./visionModel.ts";

export const CLAUDE_VISION_MODEL = "claude-opus-5-5";
// Pinned, so an ANTHROPIC_BASE_URL of the core's environment never receives the operator's key.
const ANTHROPIC_API = "https://api.anthropic.com";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export interface ClaudeVisionOptions {
  /** A test passes a fake fetch; absent, the SDK's global fetch runs. */
  fetch?: typeof fetch;
}

// An HTTP 400 whose message names the credit balance is an empty account.
const CREDIT_MESSAGE = /credit balance/i;

export function claudeError(error: unknown): unknown {
  if (error instanceof Anthropic.APIUserAbortError) return error;
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError("answer_timeout", `claude-vision: no answer in ${MODEL_CALL_TIMEOUT_MS} ms: ${errorText(error)}`);
  if (!(error instanceof Anthropic.APIError)) return error;
  const detail = `claude-vision: HTTP ${String(error.status)}: ${error.message}`;
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return new ProviderError("ERROR_KEY_DENIED_ACCESS", detail);
  if (error instanceof Anthropic.RateLimitError) return new ProviderError("ERROR_RATE_LIMIT", detail);
  if (error instanceof Anthropic.PaymentRequiredError || (error instanceof Anthropic.BadRequestError && CREDIT_MESSAGE.test(error.message))) {
    return new ProviderError("ERROR_ZERO_BALANCE", detail);
  }
  return new ProviderError("model_error", detail);
}

function imageBlock(data: string): Anthropic.Beta.BetaImageBlockParam {
  return { type: "image", source: { type: "base64", media_type: "image/png", data } };
}

export function createClaudeVisionModel(options: ClaudeVisionOptions = {}): VisionModel {
  function client(key: string): Anthropic {
    return new Anthropic({
      apiKey: key,
      timeout: MODEL_CALL_TIMEOUT_MS,
      maxRetries: 0,
      ...(options.fetch ? { fetch: options.fetch } : {}),
      baseURL: ANTHROPIC_API,
    });
  }

  async function complete(images: readonly string[], text: string, schema: Record<string, unknown>, key: string, signal: AbortSignal): Promise<RawReply> {
    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await client(key).beta.messages.create(
        {
          model: CLAUDE_VISION_MODEL,
          max_tokens: 4096,
          betas: [FALLBACK_BETA],
          fallbacks: "default",
          output_config: { effort: "low", format: { type: "json_schema", schema } },
          messages: [{ role: "user", content: [...images.map(imageBlock), { type: "text", text }] }],
        },
        { signal },
      );
    } catch (error) {
      throw claudeError(error);
    }
    const usage = { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens };
    if (message.stop_reason === "refusal") return { status: "refused", usage };
    return { status: "text", text: message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(""), usage };
  }

  return {
    price: { inputCentsPerMillion: 400, outputCentsPerMillion: 2000 },

    async ask(request: VisionRequest, key: string, signal: AbortSignal) {
      return replyOf(await complete([request.shotA, request.shotB], instruction(request), ANSWER_SCHEMA, key, signal), parseAnswer);
    },

    async askGrid(ask: GridAsk, key: string, signal: AbortSignal) {
      return replyOf(await complete([ask.picture], gridInstruction(ask), GRID_SCHEMA, key, signal), parseGridAnswer);
    },

    async listModels(key: string, signal: AbortSignal): Promise<void> {
      try {
        await client(key).models.list({ limit: 1 }, { signal });
      } catch (error) {
        throw claudeError(error);
      }
    },
  };
}
