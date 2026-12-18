// The store failures of extensions-marketplace spec 2.9 as HTTP errors: each one answers its
// code and status, and goes to the service journal with the request and the cause.

import { HttpError, unprocessable } from "../errors.ts";
import { InvalidStoreRefError } from "../storeRef.ts";
import { WebStoreHttpError } from "../webStoreClient.ts";
import { StoreSearchUnreadableError } from "./searchPageParser.ts";
import { WebStoreStatusError, WebStoreTimeoutError, WebStoreUnreachableError } from "./storeRequest.ts";

function statusError(error: WebStoreStatusError): HttpError {
  const fields = { status: error.status };
  if (error instanceof WebStoreHttpError && error.status === 204 && error.chromeVersion !== null) {
    const chromeMajor = Number(error.chromeVersion.split(".")[0]);
    return unprocessable(`The store has no version of this extension for Chrome ${chromeMajor}.`, {
      code: "web_store_no_version",
      fields: { ...fields, chromeMajor },
      cause: error,
    });
  }
  if (error instanceof WebStoreHttpError && error.status === 404) {
    return new HttpError(404, "The store has no extension with this id.", { code: "web_store_not_found", fields, cause: error });
  }
  return new HttpError(502, `The Chrome Web Store answered HTTP ${error.status}.`, { code: "web_store_failed", fields, cause: error });
}

function storeHttpError(error: unknown): HttpError | null {
  if (error instanceof InvalidStoreRefError) {
    return unprocessable("This is not a Chrome Web Store link or an extension id.", { code: "invalid_store_ref", cause: error });
  }
  if (error instanceof WebStoreUnreachableError) {
    return new HttpError(502, "Cannot reach the Chrome Web Store. Check this computer's connection.", {
      code: "web_store_unreachable",
      cause: error,
    });
  }
  if (error instanceof WebStoreTimeoutError) {
    return new HttpError(504, "The Chrome Web Store did not answer in time.", { code: "web_store_timeout", cause: error });
  }
  if (error instanceof WebStoreStatusError) return statusError(error);
  if (error instanceof StoreSearchUnreadableError) {
    return new HttpError(502, "The store search changed. Paste the extension link instead.", {
      code: "web_store_search_unreadable",
      cause: error,
    });
  }
  return null;
}

// The messages down the cause chain, such as "fetch failed: connect ECONNREFUSED 127.0.0.1:9".
export function causeChain(error: unknown): string {
  const messages: string[] = [];
  for (let current = error; current !== undefined && current !== null; current = (current as { cause?: unknown }).cause) {
    messages.push(current instanceof Error ? current.message : String(current));
  }
  return messages.join(": ");
}

// `request` is the method and the URL, which hold the extension id or the query. Every error
// that is no store failure goes up unchanged.
export function storeFailure(error: unknown, request: string): unknown {
  const mapped = storeHttpError(error);
  if (mapped === null) return error;
  if (mapped.code !== "invalid_store_ref") process.stderr.write(`${request} failed with ${mapped.code}: ${causeChain(error)}\n`);
  return mapped;
}
