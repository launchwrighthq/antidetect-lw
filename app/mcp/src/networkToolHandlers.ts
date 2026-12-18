// The network capture and response wait tools (browser-client spec 2.2, 2.3).
// Each maps to one engine method. text: true adds the body decoded as UTF-8.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  RESPONSE_WAIT_EXPIRE_MS,
  type CaptureSource,
  type NetworkCaptureParams,
  type ResponseBodyToolResult,
  type ResponseWaitToolResult,
} from "@antidetect/contracts";
import type { EngineController, ToolHandler } from "./engineController.ts";
import { WAIT_TIMEOUT_MS_DEFAULT } from "./polling.ts";
import {
  compact,
  optionalBoolean,
  optionalInteger,
  optionalString,
  optionalStringArray,
  requireString,
  type ToolArgs,
} from "./toolArgs.ts";
import { jsonResult, ToolArgumentError } from "./toolResults.ts";

const CAPTURE_SOURCES: readonly CaptureSource[] = [
  "navigation",
  "document",
  "dedicatedWorker",
  "sharedWorker",
  "serviceWorker",
  "prefetch",
];

function captureSources(args: ToolArgs): CaptureSource[] | undefined {
  const sources = optionalStringArray(args, "sources");
  const unknown = sources?.find((source) => !(CAPTURE_SOURCES as readonly string[]).includes(source));
  if (unknown !== undefined) throw new ToolArgumentError(`sources must hold only ${CAPTURE_SOURCES.join(", ")}`);
  return sources as CaptureSource[] | undefined;
}

function captureParams(args: ToolArgs): NetworkCaptureParams {
  return compact({
    urls: optionalStringArray(args, "urls"),
    resourceTypes: optionalStringArray(args, "resourceTypes"),
    sources: captureSources(args),
    captureRequestBodies: optionalBoolean(args, "captureRequestBodies"),
    captureResponseBodies: optionalBoolean(args, "captureResponseBodies"),
    maxRequestBodyBytes: optionalInteger(args, "maxRequestBodyBytes"),
    maxResponseBodyBytes: optionalInteger(args, "maxResponseBodyBytes"),
    maxTotalBodyBytes: optionalInteger(args, "maxTotalBodyBytes"),
    rawHeaders: optionalBoolean(args, "rawHeaders"),
  });
}

function expireMs(args: ToolArgs): number | undefined {
  const value = optionalInteger(args, "expireMs", 1);
  if (value !== undefined && value > RESPONSE_WAIT_EXPIRE_MS.max) {
    throw new ToolArgumentError(`expireMs must be ${RESPONSE_WAIT_EXPIRE_MS.max} or less, got ${value}`);
  }
  return value;
}

function utf8(dataBase64: string): string {
  return Buffer.from(dataBase64, "base64").toString("utf8");
}

async function readResponseBody(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const withText = optionalBoolean(args, "text") === true;
  const params = compact({
    requestId: requireString(args, "requestId"),
    offset: optionalInteger(args, "offset"),
    length: optionalInteger(args, "length", 1),
  });
  const body: ResponseBodyToolResult = await controller.call("readResponseBody", params);
  return jsonResult(withText ? { ...body, text: utf8(body.dataBase64) } : body);
}

async function responseWaitOutcome(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const waitId = requireString(args, "waitId");
  const waitMs = optionalInteger(args, "timeoutMs") ?? WAIT_TIMEOUT_MS_DEFAULT;
  const withText = optionalBoolean(args, "text") === true;
  const outcome: ResponseWaitToolResult = await controller.call("responseWaitOutcome", { waitId, waitMs });
  return jsonResult(withText ? { ...outcome, text: utf8(outcome.body.dataBase64) } : outcome);
}

export const networkToolHandlers: Readonly<Record<string, ToolHandler>> = {
  start_network_capture: async (controller, args) => jsonResult(await controller.call("startNetworkCapture", captureParams(args))),
  stop_network_capture: async (controller) => jsonResult(await controller.call("stopNetworkCapture", {})),
  read_captured_requests: async (controller, args) => {
    const params = compact({
      since: optionalInteger(args, "since"),
      limit: optionalInteger(args, "limit", 1),
      urls: optionalStringArray(args, "urls"),
    });
    return jsonResult(await controller.call("readCapturedRequests", params));
  },
  read_response_body: readResponseBody,
  arm_response_wait: async (controller, args) => {
    const params = compact({
      url: requireString(args, "url"),
      method: optionalString(args, "method"),
      status: optionalInteger(args, "status", 100),
      maxBodyBytes: optionalInteger(args, "maxBodyBytes"),
      expireMs: expireMs(args),
    });
    return jsonResult(await controller.call("armResponseWait", params));
  },
  response_wait_outcome: responseWaitOutcome,
};
