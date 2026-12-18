// Shared Vitest settings for every workspace package. Each package imports
// sharedTest and sets its own name, so one run can include every project.
// The setup file and the global setup keep a run from hanging after its last
// test (tools/vitest/killWorkerDescendants.ts, tools/vitest/closeDeadline.ts).
// isolateXdgData.ts keeps a test core out of the person's application menu.
import { fileURLToPath } from "node:url";
import type { InlineConfig } from "vitest/node";

const tool = (name: string) => fileURLToPath(new URL(`./tools/vitest/${name}`, import.meta.url));

export const sharedTest = {
  passWithNoTests: true,
  environment: "node",
  include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
  setupFiles: [tool("killWorkerDescendants.ts"), tool("isolateXdgData.ts")],
  globalSetup: [tool("closeDeadline.ts")],
} satisfies InlineConfig;
