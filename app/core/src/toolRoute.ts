// POST /api/profiles/:id/tools/:name runs one agent tool through the dispatcher
// the MCP server shares (python-client spec 2.3). The body holds the tool
// arguments without profile. Every failure answers { code, message }: 404
// unknown_tool or no_such_profile, 409 not_launched or sync_active
// (window-synchronizer spec D14), 400 invalid_argument, 408 timeout
// (browser-client spec D11), 422 for another stable engine code and 500
// internal.

import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { EngineErrorCode } from "@antidetect/contracts";
import { ToolArgumentError } from "@antidetect/mcp";
import type { CoreApi } from "./coreApi.ts";
import { HttpError } from "./errors.ts";

// A Record, so a code the contract gains fails the type check until it is listed.
const STATUS_BY_CODE: Record<EngineErrorCode, 408 | 422> = {
  not_launched: 422,
  busy: 422,
  config_mismatch: 422,
  no_such_ref: 422,
  navigation_failed: 422,
  gesture_in_progress: 422,
  text_input_unavailable: 422,
  hover_not_supported_on_touch: 422,
  multiple_not_allowed: 422,
  file_chooser_not_opened: 422,
  drop_rejected: 422,
  out_of_viewport: 422,
  invalid_paths: 422,
  not_a_file: 422,
  no_such_profile: 422,
  invalid_profile: 422,
  no_such_tab: 422,
  no_tab: 422,
  tab_hidden: 422,
  no_frame: 422,
  last_tab: 422,
  capture_not_started: 422,
  no_such_request: 422,
  no_such_wait: 422,
  body_evicted: 422,
  no_such_frame: 422,
  no_history: 422,
  button_held: 422,
  button_not_held: 422,
  key_held: 422,
  key_not_held: 422,
  touch_unavailable: 422,
  not_normal_window: 422,
  no_such_window: 422,
  timeout: 408,
  // extension-automation spec 2.13.
  extension_automation_off: 422,
  engine_without_extension_automation: 422,
  extension_not_loaded: 422,
  extension_not_in_library: 422,
  no_action: 422,
  action_disabled: 422,
  no_toolbar_window: 422,
  popup_failed: 422,
  no_options_page: 422,
  invalid_extension_path: 422,
  no_side_panel: 422,
  no_worker: 422,
  worker_start_timeout: 422,
  no_offscreen_document: 422,
  no_prompt: 422,
  no_host_permissions: 422,
  invalid_url: 422,
  unknown_command: 422,
  no_menu: 422,
  unknown_menu_item: 422,
  item_disabled: 422,
  live_load_failed: 422,
  unload_failed: 422,
  // tab-and-domain-proxy spec 2.9.
  proxy_unreachable: 422,
  invalid_proxy: 422,
  invalid_domain: 422,
  domain_taken: 422,
  too_many_rules: 422,
  engine_lacks_proxy_rules: 422,
  // download access.
  download_too_large: 422,
  path_refused: 422,
  save_failed: 422,
  download_dangerous: 422,
  no_such_download: 422,
};

// The path names the profile; the session can end while the call waits, and
// the resolver then reports no_such_profile for a profile that exists.
const NOT_LAUNCHED_CODES = new Set(["not_launched", "no_such_profile"]);

export function registerToolRoute(app: FastifyInstance, api: CoreApi): void {
  void app.register(async (scope) => {
    scope.setErrorHandler(answerToolError);
    scope.post("/api/profiles/:id/tools/:name", (request) => {
      const { id, name } = request.params as { id: string; name: string };
      return api.runTool(id, name, toolArgs(request.body));
    });
  });
}

function toolArgs(body: unknown): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  if (typeof body !== "object" || Array.isArray(body)) {
    throw new ToolArgumentError("the body must be a JSON object of tool arguments");
  }
  if ("profile" in body) throw new ToolArgumentError("profile comes from the path; leave it out of the body");
  return body as Record<string, unknown>;
}

function answerToolError(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
  const mapped = toolHttpError(error);
  if (mapped.statusCode === 500) {
    const detail = error instanceof Error && error.stack ? error.stack : String(error);
    process.stderr.write(`${request.method} ${request.url} failed: ${detail}\n`);
  }
  void reply.code(mapped.statusCode).send({ code: mapped.code, message: mapped.message });
}

export function toolHttpError(error: unknown): HttpError {
  if (error instanceof HttpError && error.code !== undefined) return error;
  const message = error instanceof Error ? error.message : String(error);
  // The engine host refuses an argument with code invalid_argument, such as a
  // modifier list on a touch profile (agent-input-gaps spec 2.2).
  if (error instanceof ToolArgumentError || isFastifyClientError(error) || codeOf(error) === "invalid_argument") {
    return new HttpError(400, message, { code: "invalid_argument" });
  }
  const code = codeOf(error);
  if (code === "unknown_tool") return new HttpError(404, message, { code });
  if (code !== undefined && NOT_LAUNCHED_CODES.has(code)) return new HttpError(409, message, { code: "not_launched" });
  if (code === "sync_active") return new HttpError(409, message, { code });
  if (code !== undefined && Object.hasOwn(STATUS_BY_CODE, code)) {
    return new HttpError(STATUS_BY_CODE[code as EngineErrorCode], message, { code });
  }
  return new HttpError(500, "internal error", { code: "internal", cause: error });
}

function codeOf(error: unknown): string | undefined {
  const code: unknown = error instanceof Error ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && code !== "" ? code : undefined;
}

// A body Fastify or its multipart parser refuses, such as malformed JSON or a
// file over the size limit, carries a 4xx status and an FST_ code.
export function isFastifyClientError(error: unknown): error is FastifyError {
  const status: unknown = error instanceof Error ? (error as { statusCode?: unknown }).statusCode : undefined;
  return typeof status === "number" && status >= 400 && status < 500 && codeOf(error)?.startsWith("FST_") === true;
}
