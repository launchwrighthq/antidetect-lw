// A vision model as the reCAPTCHA grid answer source of a puzzle entry
// (captcha puzzle mode spec 2.5, D6). One picture per ask; the cost comes from
// the token usage of the call (vision captcha solver spec D8).

import { ProviderError } from "../providers/providerErrors.ts";
import type { GridAnswerSource, GridAsk, GridReply } from "../puzzle/types.ts";
import type { SolverContext } from "../types.ts";
import { VISION_ERRORS } from "./roundDriver.ts";
import { callCents, type VisionModel } from "./visionModel.ts";

/** An answer that failed after the call was paid; the puzzle link adds costCents to the try. */
export class PaidAnswerError extends ProviderError {
  constructor(
    code: string,
    message: string,
    readonly costCents: number,
  ) {
    super(code, message);
    this.name = "PaidAnswerError";
  }
}

export function createVisionGridSource(model: VisionModel, key: string): GridAnswerSource {
  return {
    async answerGrid(ask: GridAsk, ctx: SolverContext): Promise<GridReply> {
      const reply = await model.askGrid(ask, key, ctx.signal);
      const costCents = callCents(reply.usage, model.price);
      if (reply.status !== "answer") {
        const refused = reply.status === "refused";
        const message = refused ? "the model refused the grid" : "the model gave no answer of the grid schema";
        throw new PaidAnswerError(refused ? VISION_ERRORS.modelRefused : VISION_ERRORS.badAnswer, message, costCents);
      }
      if (reply.answer.unsupported) return { status: "unsupported", costCents };
      const tiles = [...new Set(reply.answer.tiles)].filter((tile) => ask.candidates.includes(tile));
      return { status: "tiles", tiles, costCents };
    },
  };
}
