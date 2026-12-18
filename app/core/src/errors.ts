// HTTP errors the API layer throws. Each carries the status the client reads.
// The Fastify error handler turns one into a { message, code?, ...fields } body.
// The UI HttpCoreClient reads message (app/ui/src/api/client.ts).

import { HiddenDisplayFailedError, HiddenDisplayUnavailableError } from "@antidetect/engine-host";
import { OrganisationError, StatusInUseError, UnknownTagError } from "@antidetect/profiles";

export interface HttpErrorOptions {
  code?: string;
  // More body fields, such as the display of the running session on already_running.
  fields?: Record<string, unknown>;
  cause?: unknown;
}

export class HttpError extends Error {
  readonly statusCode: number;
  // A stable code the client branches on, such as the codes of the tool route.
  readonly code: string | undefined;
  readonly fields: Record<string, unknown>;

  constructor(statusCode: number, message: string, options: HttpErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = "HttpError";
    this.statusCode = statusCode;
    this.code = options.code;
    this.fields = options.fields ?? {};
  }
}

export function badRequest(message: string): HttpError {
  return new HttpError(400, message);
}

// not_found is also the code of a failed batch item (bulk-actions D3).
export const NOT_FOUND_CODE = "not_found";

export function notFound(message: string): HttpError {
  return new HttpError(404, message, { code: NOT_FOUND_CODE });
}

// A request that clashes with the current state, such as a launch of a profile
// that already runs.
export function conflict(message: string, options: HttpErrorOptions = {}): HttpError {
  return new HttpError(409, message, options);
}

// A launch the current configuration cannot serve, such as a TOR profile with no
// local TOR endpoint. 422 tells the client the request is valid but unservable.
export function unprocessable(message: string, options: HttpErrorOptions = {}): HttpError {
  return new HttpError(422, message, options);
}

// The hidden display errors of the engine host (hidden-display spec 2.2, 2.7).
// Every other error goes up unchanged.
export function displayHttpError(error: unknown): unknown {
  if (error instanceof HiddenDisplayUnavailableError) {
    return unprocessable(error.message, { code: "display_unavailable", cause: error });
  }
  if (error instanceof HiddenDisplayFailedError) {
    return new HttpError(503, error.message, { code: "display_failed", cause: error });
  }
  return error;
}

// The refused tag and status changes of the profile store (organisation spec
// 2.3, 2.4). The store error names its code and status. Every other error goes up unchanged.
export function organisationHttpError(error: unknown): unknown {
  if (!(error instanceof OrganisationError)) return error;
  const fields: Record<string, unknown> = {};
  if (error instanceof StatusInUseError) fields.count = error.count;
  if (error instanceof UnknownTagError) fields.tagIds = error.tagIds;
  return new HttpError(error.httpStatus, error.message, { code: error.code, fields, cause: error });
}

// Fastify's refusal of a body over the bodyLimit of its route.
export function isBodyTooLarge(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "FST_ERR_CTP_BODY_TOO_LARGE";
}

// A trashed profile refuses every action but read, restore and delete (organisation spec 2.7).
export function profileInTrash(id: string): HttpError {
  return conflict(`profile ${id} is in the trash; restore it first`, { code: "profile_in_trash" });
}
