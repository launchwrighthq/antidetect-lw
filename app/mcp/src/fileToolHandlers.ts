// The upload and cookie tools of agent-control spec 2.6, 2.11 and 2.12.
// set_input_files arms the engine's one-shot file slot, clicks the opener with a
// human gesture, and reads how the page's chooser took the files.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { UploadedFile } from "@antidetect/contracts";
import type { EngineController } from "./engineController.ts";
import { checkUploadPaths } from "./pathCheck.ts";
import { optionalNumber, optionalStringArray, requireString, type ToolArgs } from "./toolArgs.ts";
import { jsonResult, ToolError } from "./toolResults.ts";

export const DEFAULT_CHOOSER_TIMEOUT_MS = 5000;

export async function setInputFiles(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const ref = requireString(args, "ref");
  const waitMs = optionalNumber(args, "timeoutMs") ?? DEFAULT_CHOOSER_TIMEOUT_MS;
  const paths = await checkUploadPaths(args["paths"]);
  const files = await uploadThroughChooser(controller, paths, waitMs, ref, () =>
    controller.call("click", { ref, humanInput: true }),
  );
  return jsonResult({ ok: true, files });
}

// Arms the one-shot file slot, runs the click that opens the chooser and reads
// how the chooser took the files. what names the opener in a log line.
export async function uploadThroughChooser(
  controller: EngineController,
  paths: string[],
  waitMs: number,
  what: string,
  click: () => Promise<unknown>,
): Promise<UploadedFile[]> {
  await controller.call("armFileChooser", { paths });
  try {
    await click();
  } catch (clickError) {
    await clearArmedSlot(controller, what);
    throw clickError;
  }
  const outcome = await controller.call("fileChooserOutcome", { waitMs });
  switch (outcome.state) {
    case "consumed":
      return outcome.files ?? [];
    case "refused":
      throw new ToolError(
        outcome.code ?? "multiple_not_allowed",
        `the page's file chooser took fewer files than the ${paths.length} named`,
      );
    case "expired":
      throw new ToolError("file_chooser_not_opened", `the page opened no file chooser within ${waitMs}ms`);
  }
}

// waitMs 0 ends the wait at once, and the engine clears the slot. The caller
// returns the click error, so a failure here only goes to the log.
async function clearArmedSlot(controller: EngineController, what: string): Promise<void> {
  try {
    await controller.call("fileChooserOutcome", { waitMs: 0 });
  } catch (err) {
    process.stderr.write(
      `set_input_files: could not clear the armed file slot after the click on ${what} failed: ${
        err instanceof Error ? err.message : String(err)
      }\n`,
    );
  }
}

// The core plans the drag path from the window edge and ignores this empty one.
export async function dropFiles(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const ref = requireString(args, "ref");
  const paths = await checkUploadPaths(args["paths"]);
  await controller.call("dropFiles", { ref, paths, path: [] });
  return jsonResult({ ok: true });
}

export async function getCookies(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const urls = optionalStringArray(args, "urls");
  return jsonResult(await controller.call("getCookies", urls !== undefined ? { urls } : {}));
}
