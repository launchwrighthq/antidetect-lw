// Resolve the command that launches the reference fake engine (engine/fake-engine)
// for tests. The host uses it when no real engine binary is set. The fake engine
// reads its device config over the IPC launch call, so the arguments are the
// socket path, the extension switches and the cookie import switch.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { EngineCommand } from "./engineCommand.ts";

const FAKE_ENGINE_MAIN = "../../../engine/fake-engine/src/main.ts";
// The prefix of the test switches of engine/fake-engine/src/loadedExtensions.ts.
export const FAKE_ENGINE_SWITCH_PREFIX = "--fake-engine-";
const FAKE_ENGINE_TSX = "../../../engine/fake-engine/node_modules/.bin/tsx";

// switches carries the switches of extensionLaunchArgs and cookieImportArgs,
// which the fake engine parses as the real engine does, and its own test
// switches.
export function fakeEngineCommand(socketPath: string, switches: readonly string[] = []): EngineCommand {
  const main = fileURLToPath(new URL(FAKE_ENGINE_MAIN, import.meta.url));
  const tsx = fileURLToPath(new URL(FAKE_ENGINE_TSX, import.meta.url));
  if (!existsSync(main)) {
    throw new Error(`fake engine entry not found at ${main}; set enginePath to a real engine binary`);
  }
  if (!existsSync(tsx)) {
    throw new Error(`tsx runner not found at ${tsx}; run the workspace install or set enginePath`);
  }
  return { file: tsx, args: [main, "--socket", socketPath, ...switches] };
}
