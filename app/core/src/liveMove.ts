// One live move of a running engine (agent-display spec 2.3, 2.7). The engine
// moves every window of the profile and answers the new state.

import { EngineCallError, type AutomationClient } from "@antidetect/engine-host";
import type { LaunchDisplay } from "@antidetect/contracts";
import { conflict, HttpError } from "./errors.ts";
import { lacksEngineMethod } from "./extensionEngineGate.ts";

// The first engine build with setDesktopPresence. The release keeps the
// Chromium version, so the message names the release, not a new number.
export const LIVE_MOVE_ENGINE_VERSION = "159.0.8154.58";
export const LIVE_MOVE_TIMEOUT_MS = 10_000;

// moved: the engine answered the new state. no_live_move: the build has no
// method. ended: the engine went away during the call.
export type EngineMoveOutcome = "moved" | "no_live_move" | "ended";

export async function moveEngine(
  automation: Pick<AutomationClient, "direct">,
  display: LaunchDisplay,
  timeoutMs = LIVE_MOVE_TIMEOUT_MS,
): Promise<EngineMoveOutcome> {
  const onDesktop = display === "visible";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new EngineCallError("timeout", `setDesktopPresence got no answer from the engine in ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  try {
    const result = await Promise.race([automation.direct("setDesktopPresence", { onDesktop }), deadline]);
    if (result.onDesktop !== onDesktop) {
      throw displayFailed(`the engine answered onDesktop ${String(result.onDesktop)} to a move with onDesktop ${String(onDesktop)}`);
    }
    return "moved";
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (lacksEngineMethod(error)) return "no_live_move";
    if (lostEngine(error)) return "ended";
    if (!(error instanceof EngineCallError)) throw error;
    throw displayFailed(`the engine did not move its windows: ${error.code}: ${error.message}`, error);
  } finally {
    clearTimeout(timer);
  }
}

// The socket errors of ipcClient.ts: the engine closed or crashed during the call.
function lostEngine(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as NodeJS.ErrnoException).code;
  return code === "EPIPE" || code === "ECONNRESET" || /^engine (socket|client) (is )?closed/.test(error.message);
}

export function displayFailed(message: string, cause?: unknown): HttpError {
  return new HttpError(503, message, { code: "display_failed", cause });
}

export function engineTooOld(profileId: string, engineVersion: string): HttpError {
  return conflict(
    `profile ${profileId} runs engine ${engineVersion}, and this build of it cannot move its windows off the desktop; install the current build of the engine release ${LIVE_MOVE_ENGINE_VERSION} or a newer release, then launch the profile again`,
    { code: "engine_too_old", fields: { engineVersion, liveMoveVersion: LIVE_MOVE_ENGINE_VERSION } },
  );
}
