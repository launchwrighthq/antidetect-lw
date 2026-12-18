// The two vendor clients against a fake fetch (vision captcha solver spec 2.6,
// D5, D6, D7; 3.3 rows "Test" and "Refusal and timeout"). No request leaves
// the process.

import { describe, expect, it } from "vitest";
import { ProviderError } from "../../../src/solvers/providers/providerErrors.ts";
import { CLAUDE_VISION_MODEL, createClaudeVisionModel } from "../../../src/solvers/vision/claudeVision.ts";
import { createOpenAiVisionModel, OPENAI_VISION_MODEL } from "../../../src/solvers/vision/openaiVision.ts";
import { ANSWER_SCHEMA, type VisionAnswer, type VisionRequest } from "../../../src/solvers/vision/visionModel.ts";

const KEY = "sk-test-0123456789abcdef"; // fake key: publish-audit: allow, gitleaks:allow
const REQUEST: VisionRequest = { shotA: "aW1hZ2UtQQ==", shotB: "aW1hZ2UtQg==", width: 520, height: 552 };
const ANSWER: VisionAnswer = { prompt: "Drag the piece", actions: [{ type: "drag", x: 40, y: 300, toX: 400, toY: 120 }], submit: { x: 480, y: 530 }, skip: false };

interface Sent {
  url: string;
  method: string;
  headers: Headers;
  body: Record<string, unknown> | undefined;
}

function fakeFetch(status: number, body: unknown): { fetch: typeof fetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const fake = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const raw = typeof init.body === "string" ? init.body : undefined;
    sent.push({ url: String(input), method: init.method ?? "GET", headers: new Headers(init.headers), body: raw === undefined ? undefined : (JSON.parse(raw) as Record<string, unknown>) });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  return { fetch: fake as typeof fetch, sent };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ProviderError);
  expect((error as ProviderError).message).not.toContain(KEY);
  return (error as ProviderError).code;
}

const signal = new AbortController().signal;

function claudeMessage(extra: Record<string, unknown>): Record<string, unknown> {
  return { id: "msg_1", type: "message", role: "assistant", model: CLAUDE_VISION_MODEL, stop_sequence: null, usage: { input_tokens: 2000, output_tokens: 300 }, ...extra };
}

function claudeError(type: string, message: string): Record<string, unknown> {
  return { type: "error", error: { type, message } };
}

describe("Claude vision client", () => {
  it("sends both images, the schema, effort low and the fallback beta, and reads the answer and usage", async () => {
    const { fetch, sent } = fakeFetch(200, claudeMessage({ content: [{ type: "text", text: JSON.stringify(ANSWER) }], stop_reason: "end_turn" }));
    const reply = await createClaudeVisionModel({ fetch }).ask(REQUEST, KEY, signal);

    expect(reply).toEqual({ status: "answer", answer: ANSWER, usage: { inputTokens: 2000, outputTokens: 300 } });
    const [request] = sent;
    expect(request!.method).toBe("POST");
    expect(new URL(request!.url).origin + new URL(request!.url).pathname).toBe("https://api.anthropic.com/v1/messages");
    // The installed SDK sends an apiKey as a bearer token.
    expect(request!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(request!.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(request!.body).toMatchObject({
      model: "claude-opus-5-5",
      max_tokens: 4096,
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: ANSWER_SCHEMA } },
    });
    expect(request!.body).not.toHaveProperty("thinking");
    const content = (request!.body!.messages as Array<{ content: Array<Record<string, unknown>> }>)[0]!.content;
    expect(content.map((block) => block.type)).toEqual(["image", "image", "text"]);
    expect(content[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: REQUEST.shotA } });
    expect(content[1]).toMatchObject({ source: { data: REQUEST.shotB } });
  });

  it("reads stop_reason refusal as a refused reply", async () => {
    const { fetch } = fakeFetch(200, claudeMessage({ content: [], stop_reason: "refusal", stop_details: { type: "refusal", category: null, explanation: null } }));
    expect(await createClaudeVisionModel({ fetch }).ask(REQUEST, KEY, signal)).toEqual({ status: "refused", usage: { inputTokens: 2000, outputTokens: 300 } });
  });

  it("reads text that is not the schema as malformed", async () => {
    const { fetch } = fakeFetch(200, claudeMessage({ content: [{ type: "text", text: "I see birds" }], stop_reason: "end_turn" }));
    expect((await createClaudeVisionModel({ fetch }).ask(REQUEST, KEY, signal)).status).toBe("malformed");
  });

  it("maps 401, 403, 429 and the credit balance 400 to the codes of 2.2", async () => {
    const cases: Array<[number, Record<string, unknown>, string]> = [
      [401, claudeError("authentication_error", "invalid x-api-key"), "ERROR_KEY_DENIED_ACCESS"],
      [403, claudeError("permission_error", "not allowed"), "ERROR_KEY_DENIED_ACCESS"],
      [429, claudeError("rate_limit_error", "slow down"), "ERROR_RATE_LIMIT"],
      [400, claudeError("invalid_request_error", "Your credit balance is too low to access the Anthropic API."), "ERROR_ZERO_BALANCE"],
      [500, claudeError("api_error", "boom"), "model_error"],
    ];
    for (const [status, body, code] of cases) {
      const { fetch } = fakeFetch(status, body);
      expect(await codeOf(createClaudeVisionModel({ fetch }).ask(REQUEST, KEY, signal))).toBe(code);
    }
  });

  it("lists models on Test: 200 passes, 401 throws ERROR_KEY_DENIED_ACCESS", async () => {
    const ok = fakeFetch(200, { data: [], has_more: false, first_id: null, last_id: null });
    await createClaudeVisionModel({ fetch: ok.fetch }).listModels(KEY, signal);
    expect(ok.sent[0]!.method).toBe("GET");
    expect(new URL(ok.sent[0]!.url).pathname).toBe("/v1/models");

    const denied = fakeFetch(401, claudeError("authentication_error", "invalid x-api-key"));
    expect(await codeOf(createClaudeVisionModel({ fetch: denied.fetch }).listModels(KEY, signal))).toBe("ERROR_KEY_DENIED_ACCESS");
  });
});

function openAiResponse(content: Array<Record<string, unknown>>, status = "completed"): Record<string, unknown> {
  return {
    id: "resp_1",
    object: "response",
    status,
    model: OPENAI_VISION_MODEL,
    output: [{ type: "message", id: "msg_1", role: "assistant", status: "completed", content }],
    usage: { input_tokens: 1500, output_tokens: 200, total_tokens: 1700 },
  };
}

function openAiError(message: string, code: string | null = null): Record<string, unknown> {
  return { error: { message, type: "error", code } };
}

describe("OpenAI vision client", () => {
  it("sends both images as input_image data URLs and the strict schema to the dated model", async () => {
    const { fetch, sent } = fakeFetch(200, openAiResponse([{ type: "output_text", text: JSON.stringify(ANSWER), annotations: [] }]));
    const reply = await createOpenAiVisionModel({ fetch }).ask(REQUEST, KEY, signal);

    expect(reply).toEqual({ status: "answer", answer: ANSWER, usage: { inputTokens: 1500, outputTokens: 200 } });
    const [request] = sent;
    expect(new URL(request!.url).origin + new URL(request!.url).pathname).toBe("https://api.openai.com/v1/responses");
    expect(request!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(request!.body).toMatchObject({
      model: "gpt-6.2-astra",
      text: { format: { type: "json_schema", name: "hcaptcha_answer", strict: true, schema: ANSWER_SCHEMA } },
    });
    const content = (request!.body!.input as Array<{ content: Array<Record<string, unknown>> }>)[0]!.content;
    expect(content.map((part) => part.type)).toEqual(["input_image", "input_image", "input_text"]);
    expect(content[0]).toMatchObject({ image_url: `data:image/png;base64,${REQUEST.shotA}` });
    expect(content[1]).toMatchObject({ image_url: `data:image/png;base64,${REQUEST.shotB}` });
  });

  it("reads a refusal part as a refused reply and an incomplete response as malformed", async () => {
    const refused = fakeFetch(200, openAiResponse([{ type: "refusal", refusal: "I can't help with that." }]));
    expect((await createOpenAiVisionModel({ fetch: refused.fetch }).ask(REQUEST, KEY, signal)).status).toBe("refused");
    const cut = fakeFetch(200, openAiResponse([{ type: "output_text", text: '{"prompt":', annotations: [] }], "incomplete"));
    expect((await createOpenAiVisionModel({ fetch: cut.fetch }).ask(REQUEST, KEY, signal)).status).toBe("malformed");
  });

  it("maps 401, 429, insufficient_quota and 500 to the codes of 2.2", async () => {
    const cases: Array<[number, Record<string, unknown>, string]> = [
      [401, openAiError("Incorrect API key provided", "invalid_api_key"), "ERROR_KEY_DENIED_ACCESS"],
      [429, openAiError("Rate limit reached", "rate_limit_exceeded"), "ERROR_RATE_LIMIT"],
      [429, openAiError("You exceeded your current quota", "insufficient_quota"), "ERROR_ZERO_BALANCE"],
      [500, openAiError("server error"), "model_error"],
    ];
    for (const [status, body, code] of cases) {
      const { fetch } = fakeFetch(status, body);
      expect(await codeOf(createOpenAiVisionModel({ fetch }).ask(REQUEST, KEY, signal))).toBe(code);
    }
  });

  it("lists models on Test: 200 passes, 401 throws ERROR_KEY_DENIED_ACCESS", async () => {
    const ok = fakeFetch(200, { object: "list", data: [] });
    await createOpenAiVisionModel({ fetch: ok.fetch }).listModels(KEY, signal);
    expect(new URL(ok.sent[0]!.url).pathname).toBe("/v1/models");

    const denied = fakeFetch(401, openAiError("Incorrect API key provided", "invalid_api_key"));
    expect(await codeOf(createOpenAiVisionModel({ fetch: denied.fetch }).listModels(KEY, signal))).toBe("ERROR_KEY_DENIED_ACCESS");
  });
});

// Both SDKs call a connection error whose text names a timeout a timeout. A
// live OpenAI try on 2026-12-14 ended as answer_timeout in under 3 s, and the
// message hid the cause.
describe("a connection timeout of either client", () => {
  const timedOut = (async () => {
    throw new Error("connect ETIMEDOUT 192.0.2.1:443");
  }) as unknown as typeof fetch;

  it("is answer_timeout with the SDK text in the message", async () => {
    for (const model of [createOpenAiVisionModel({ fetch: timedOut }), createClaudeVisionModel({ fetch: timedOut })]) {
      const error = await model.ask(REQUEST, KEY, signal).then(
        () => undefined,
        (caught: unknown) => caught as ProviderError,
      );
      expect(error?.code).toBe("answer_timeout");
      // OpenAI keeps the fetch error as the cause; the Anthropic SDK keeps only its own text.
      expect(error?.message).toMatch(/ETIMEDOUT|timed out/);
    }
  });
});
