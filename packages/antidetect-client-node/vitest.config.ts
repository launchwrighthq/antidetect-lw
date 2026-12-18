import { defineConfig } from "vitest/config";
import { sharedTest } from "../../vitest.shared.ts";

// The daemon suite runs through vitest.daemon.config.ts only.
export default defineConfig({
  test: { ...sharedTest, name: "antidetect-lw-node", exclude: ["**/node_modules/**", "**/*.daemon.test.ts"] },
});
