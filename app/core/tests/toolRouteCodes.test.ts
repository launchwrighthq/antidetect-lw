// The HTTP status of each tool error (python-client spec 2.3, browser-client
// spec D11): 408 for timeout, 422 for every other stable engine code, 400 for
// a wrong argument and 500 for an error with no stable code.

import { describe, expect, it } from "vitest";
import { ToolArgumentError, ToolError } from "@antidetect/mcp";
import { toolHttpError } from "../src/toolRoute.ts";

function coded(code: string): Error {
  return Object.assign(new Error(`${code} happened`), { code });
}

describe("toolHttpError", () => {
  it("answers 408 for timeout from the engine or from a tool wait", () => {
    expect(toolHttpError(coded("timeout"))).toMatchObject({ statusCode: 408, code: "timeout", message: "timeout happened" });
    const wait = toolHttpError(new ToolError("timeout", "wait_for_url: timed out after 50ms"));
    expect(wait).toMatchObject({ statusCode: 408, code: "timeout", message: "wait_for_url: timed out after 50ms" });
  });

  it.each([
    "no_tab",
    "capture_not_started",
    "no_such_request",
    "no_such_wait",
    "body_evicted",
    "no_such_frame",
    "out_of_viewport",
    "no_history",
    "button_held",
    "button_not_held",
    "key_held",
    "key_not_held",
    "text_input_unavailable",
    "touch_unavailable",
  ])(
    "answers 422 for %s",
    (code) => {
      expect(toolHttpError(coded(code))).toMatchObject({ statusCode: 422, code });
    },
  );

  it("answers 409 sync_active with the message for an input tool on a sync profile", () => {
    const refused = toolHttpError(new ToolError("sync_active", "profile Alpha follows the sync led by Leader"));
    expect(refused).toMatchObject({ statusCode: 409, code: "sync_active", message: "profile Alpha follows the sync led by Leader" });
  });

  it("answers 400 for a wrong argument and 500 for an error with no stable code", () => {
    expect(toolHttpError(new ToolArgumentError("give value or label, not both"))).toMatchObject({ statusCode: 400, code: "invalid_argument" });
    expect(toolHttpError(new Error("the arrow keys stopped"))).toMatchObject({ statusCode: 500, code: "internal", message: "internal error" });
    expect(toolHttpError(coded("invalid_params"))).toMatchObject({ statusCode: 500, code: "internal" });
    expect(toolHttpError(coded("invalid_argument"))).toMatchObject({ statusCode: 400, code: "invalid_argument" });
  });
});
