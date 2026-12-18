// Checks of the JSON values that the daemon answers.

import { AntidetectError } from "./errors.ts";

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The bytes of strict base64 text. Other text throws bad_result with the tool name. */
export function decodeBase64(text: unknown, tool: string): Buffer {
  if (typeof text !== "string" || !BASE64.test(text)) {
    throw new AntidetectError("bad_result", `${tool} returned data that is not base64`, null);
  }
  return Buffer.from(text, "base64");
}
