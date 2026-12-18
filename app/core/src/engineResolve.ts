// The engine of one launch (engine-version-updates D12, 2.8). A profile on
// Latest (engineMajor null) runs the newest usable major; a pinned profile runs
// the newest usable point of its major, and a pin to a major with no usable
// engine is refused with the install command.

import type { EngineStore, InstalledEngine } from "./engineStore.ts";
import { unprocessable } from "./errors.ts";

export function resolveLaunchEngine(store: EngineStore, engineMajor: number | null): InstalledEngine {
  const engine = engineMajor === null ? store.latest() : store.forMajor(engineMajor);
  if (engine) return engine;
  const install = `tools/engine-install.sh ${engineMajor ?? "latest"}`;
  const what = engineMajor === null ? "No usable engine is installed" : `No usable engine of Chrome ${engineMajor} is installed`;
  throw unprocessable(`${what}; install one with ${install}`, {
    code: "engine_not_installed",
    fields: { major: engineMajor, install },
  });
}
