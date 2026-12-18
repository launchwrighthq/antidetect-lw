// The error body of every team server answer: {code, message, ...fields}
// (TeamErrorBody of contracts/src/teamApi.ts). A 500 hides the stack.
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import type { TeamErrorCode } from "@antidetect/contracts";

// internal is the 500 body.
export type ServerErrorCode = TeamErrorCode | "invalid_request" | "email_taken" | "internal";

export class TeamHttpError extends Error {
  override name = "TeamHttpError";
  constructor(
    readonly status: number,
    readonly code: ServerErrorCode,
    message: string,
    readonly fields: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export function badRequest(message: string, fields: Record<string, unknown> = {}): TeamHttpError {
  return new TeamHttpError(400, "invalid_request", message, fields);
}

export function notFound(what: string): TeamHttpError {
  return new TeamHttpError(404, "not_found", `${what} not found`);
}

export function teamErrorHandler(error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply): void {
  if (error instanceof TeamHttpError) {
    void reply.status(error.status).send({ code: error.code, message: error.message, ...error.fields });
    return;
  }
  const status = (error as FastifyError).statusCode;
  if (status !== undefined && status >= 400 && status < 500) {
    void reply.status(status).send({ code: "invalid_request", message: error.message });
    return;
  }
  request.log.error({ err: error, url: request.url, method: request.method }, "team server request failed");
  void reply.status(500).send({ code: "internal", message: "internal server error" });
}
