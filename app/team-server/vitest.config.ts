import { defineConfig } from "vitest/config";
import { sharedTest } from "../../vitest.shared.ts";

// The containers start once per run; each test file then takes its own
// database and bucket. Files run one at a time so the replica processes and
// the containers share the machine with the outside load.
export default defineConfig({
  test: {
    ...sharedTest,
    name: "team-server",
    // Teardown runs in reverse, so the close deadline starts after the containers stop.
    globalSetup: [...sharedTest.globalSetup, "./tests/support/globalSetup.ts"],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
