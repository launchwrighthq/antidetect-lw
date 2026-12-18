// The vision grid answer source (captcha puzzle mode spec 2.5, D6; 3.3 row
// "Source requests") against a fake fetch for both vendors. No request leaves
// the process.

import { describe, expect, it } from "vitest";
import { createClaudeVisionModel } from "../../../src/solvers/vision/claudeVision.ts";
import { GRID_SCHEMA, gridInstruction, parseGridAnswer } from "../../../src/solvers/vision/gridAnswer.ts";
import { createOpenAiVisionModel } from "../../../src/solvers/vision/openaiVision.ts";
import { createVisionGridSource, PaidAnswerError } from "../../../src/solvers/vision/visionGridSource.ts";
import type { GridAsk } from "../../../src/solvers/puzzle/types.ts";
import { FakeHcaptchaTab, ScriptedModel, steppedClock, visionContext } from "./fakeHcaptcha.ts";

const KEY = "sk-test-0123456789abcdef"; // fake key: publish-audit: allow, gitleaks:allow
const ASK: GridAsk = {
  picture: "Z3JpZC1waWN0dXJl",
  width: 300,
  height: 300,
  rows: 3,
  columns: 3,
  prompt: "Select all images with traffic lights",
  candidates: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  pageUrl: "https://www.google.com/recaptcha/api2/demo",
  siteKey: "6Le-wvkSAAAAAPBMRTvw0Q4Muexq9bi0DJwx_mJ-",
};

interface Sent {
  url: string;
  body: Record<string, unknown>;
}

function fakeFetch(body: unknown): { fetch: typeof fetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const fake = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    sent.push({ url: String(input), body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetch: fake as typeof fetch, sent };
}

function context() {
  const clock = steppedClock();
  return visionContext(new FakeHcaptchaTab(clock), clock);
}

const answerText = (tiles: number[], unsupported = false): string => JSON.stringify({ prompt: ASK.prompt, tiles, unsupported });

describe("the grid instruction and schema", () => {
  it("numbers the tiles left to right, top to bottom, and names the prompt and the candidates", () => {
    const text = gridInstruction({ rows: 4, columns: 4, prompt: "Select all squares with buses", candidates: [3, 7] });
    expect(text).toContain("4 rows and 4 columns");
    expect(text).toContain("from 1 to 16, left to right, then top to bottom");
    expect(text).toContain("tile 4 is top right, tile 16 is bottom right");
    expect(text).toContain('"Select all squares with buses"');
    expect(text).toContain("candidates: 3, 7");
  });

  it("reads the schema shape and refuses text that is not it", () => {
    expect(parseGridAnswer(answerText([2, 5]))).toEqual({ prompt: ASK.prompt, tiles: [2, 5], unsupported: false });
    expect(parseGridAnswer("I see traffic lights")).toBeUndefined();
    expect(parseGridAnswer(JSON.stringify({ prompt: "x", tiles: [1.5], unsupported: false }))).toBeUndefined();
    expect(parseGridAnswer(JSON.stringify({ prompt: "x", tiles: [1] }))).toBeUndefined();
  });
});

describe("the vision grid source over Claude", () => {
  it("sends one picture, the grid instruction and the tile schema, and keeps only candidate tiles", async () => {
    const message = { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", stop_sequence: null, stop_reason: "end_turn" };
    const { fetch, sent } = fakeFetch({ ...message, content: [{ type: "text", text: answerText([2, 5, 5, 12]) }], usage: { input_tokens: 2000, output_tokens: 300 } });
    const source = createVisionGridSource(createClaudeVisionModel({ fetch }), KEY);

    const reply = await source.answerGrid({ ...ASK, candidates: [2, 3, 12] }, context());

    expect(reply).toEqual({ status: "tiles", tiles: [2, 12], costCents: (2000 * 400 + 300 * 2000) / 1_000_000 });
    const [request] = sent;
    expect(new URL(request!.url).pathname).toBe("/v1/messages");
    expect(request!.body).toMatchObject({ output_config: { effort: "low", format: { type: "json_schema", schema: GRID_SCHEMA } } });
    const content = (request!.body.messages as Array<{ content: Array<Record<string, unknown>> }>)[0]!.content;
    expect(content.map((block) => block.type)).toEqual(["image", "text"]);
    expect(content[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: ASK.picture } });
    expect(content[1]!.text).toBe(gridInstruction({ ...ASK, candidates: [2, 3, 12] }));
  });
});

describe("the vision grid source over OpenAI", () => {
  function openAiResponse(text: string): Record<string, unknown> {
    return {
      id: "resp_1",
      object: "response",
      status: "completed",
      model: "gpt-6.2-astra",
      output: [{ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }],
      usage: { input_tokens: 1500, output_tokens: 200, total_tokens: 1700 },
    };
  }

  it("sends one input_image and the strict recaptcha_grid schema", async () => {
    const { fetch, sent } = fakeFetch(openAiResponse(answerText([1, 9])));
    const reply = await createVisionGridSource(createOpenAiVisionModel({ fetch }), KEY).answerGrid(ASK, context());

    expect(reply).toEqual({ status: "tiles", tiles: [1, 9], costCents: (1500 * 800 + 200 * 4000) / 1_000_000 });
    const [request] = sent;
    expect(new URL(request!.url).pathname).toBe("/v1/responses");
    expect(request!.body).toMatchObject({ text: { format: { type: "json_schema", name: "recaptcha_grid", strict: true, schema: GRID_SCHEMA } } });
    const content = (request!.body.input as Array<{ content: Array<Record<string, unknown>> }>)[0]!.content;
    expect(content.map((part) => part.type)).toEqual(["input_image", "input_text"]);
    expect(content[0]).toMatchObject({ image_url: `data:image/png;base64,${ASK.picture}` });
  });

  it("answers unsupported with the cost of the call", async () => {
    const { fetch } = fakeFetch(openAiResponse(answerText([], true)));
    const reply = await createVisionGridSource(createOpenAiVisionModel({ fetch }), KEY).answerGrid(ASK, context());
    expect(reply).toEqual({ status: "unsupported", costCents: 2 });
  });
});

describe("a refused or malformed grid reply", () => {
  it("throws PaidAnswerError with the code and the cost of the call", async () => {
    const usage = { inputTokens: 2000, outputTokens: 300 };
    for (const [status, code] of [
      ["refused", "model_refused"],
      ["malformed", "bad_answer"],
    ] as const) {
      const model = new ScriptedModel([]);
      model.gridReplies.push({ status, usage });
      const error = await createVisionGridSource(model, KEY)
        .answerGrid(ASK, context())
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(PaidAnswerError);
      expect(error).toMatchObject({ code });
      expect((error as PaidAnswerError).costCents).toBeCloseTo(1.4);
      expect(model.keys).toEqual([KEY]);
    }
  });
});
