import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { sharedTest } from "../../vitest.shared.ts";

export default defineConfig({
  plugins: [react()],
  test: {
    ...sharedTest,
    name: "ui",
    environment: "jsdom",
    setupFiles: [...sharedTest.setupFiles, "./tests/setup.ts"],
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx", "src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
