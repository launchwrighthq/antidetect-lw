import { defineConfig } from "vitest/config";
import { sharedTest } from "../../vitest.shared.ts";

// The contract suite on a core daemon with the fake engine: every *.daemon.test.ts file.
export default defineConfig({
  test: { ...sharedTest, name: "antidetect-lw-node-daemon", include: ["tests/**/*.daemon.test.ts"] },
});
